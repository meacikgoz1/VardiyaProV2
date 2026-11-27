"""Sözlüksel öncelikli CP-SAT nöbet/mesai çözücüsü (FastAPI'siz saf modül).

Girdi, TS tarafında kurulan "tel modeli"dir (`src/engines/cpsat/wire.ts`): takvim, izin çevresi
kuralları ve saat hesabı yalnızca TS'de türetilir, burada yalnızca kısıt olarak uygulanır. Böylece
telefon motoru ile sunucu aynı kesin kuralları görür. Modelde ad, birim adı ya da kimlik yoktur.

Kesin kurallar: nöbet sonrası dinlenme (24 saat), izin/istek/izin hafta sonu engelleri, kilitler,
günlük nöbet sayısı (tam), kişiye özel nöbet sayısı, mesai sayısı (aşılmaz; yalnız "ek mesai"
günlerinde aşılabilir). Mesai sayısına ulaşılamıyorsa açık, ilk adımda en aza indirilir.

Hedefler sırayla en iyilenir; her adımın değeri kilitlenip sonrakine geçilir. Bir adımın "kanıtlı"
sayılması için o adımın ve önceki tüm adımların OPTIMAL kapanmış olması gerekir.

Komut satırı:  python lexsolver.py < istek.json > yanit.json
"""
import json
import os
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional

from ortools.sat.python import cp_model

# Küçük tercihler (eşitlik bozucu) kullanıcı kuralı değildir: kanıtı için süre harcanmaz
CAP_SECONDS = {"tidy": 0.5}

MAX_PERSONS = 80
MAX_VARIANTS = 16
MIN_TIME_MS = 200
MAX_TIME_MS = 15000

# Adımlara ayrılan zamanın göreli ağırlığı (erken biten adımın süresi sonrakilere kalır)
WEIGHT = {
    "short": 3.0, "shortAsk": 1.0, "gap": 2.0, "gunAsiri": 6.0, "gunAsiriPeak": 1.0, "nobetRange": 2.0,
    "nobetCap": 1.0, "overtimeCap": 3.0, "dayOnly": 1.0, "overtime": 2.0, "overtimeGroup": 3.0, "weekend": 2.0, "holiday": 1.0, "gapBalance": 1.5,
    "mesaiRuns": 1.5, "heavyWeek": 2.0, "weekLoad": 2.0, "tidy": 1.0,
}


class BadRequest(ValueError):
    pass


def default_order(rules: Dict[str, Any]) -> List[str]:
    """Varsayılan öncelik sırası.

    eksik mesai → (sert boşluk) → nöbet farkı en çok 1 → mesai farkı en çok bir birim (otCap) → hafta sonu
    eşitliği (anahtarı açıksa; gerekirse gün aşırı eklenir) → gün aşırı → (esnek boşluk) → yoğun hafta
    (haftalık düzenden çok mesai + hafta sonu nöbeti) → haftalık düzeni aşma → yalnız mesai tutanlar eksiye
    düşmesin → nöbet farkı → fazla mesai farkı → uzun boşluk adaleti → mesainin haftalara yayılması →
    hafta sonu eşitliği (anahtarı kapalıysa).
    """
    head = ["short", "shortAsk"]
    caps = []
    if rules.get("equalizeNobet", True):
        caps.append("nobetCap")
    if rules.get("equalizeOvertime", True) and int(rules.get("otCap") or 0) > 0:
        caps.append("overtimeCap")
    if rules.get("equalizeWeekend"):
        caps.append("weekend")
    ga = [] if rules.get("gunAsiri") == "free" else ["gunAsiri", "gunAsiriPeak"]
    duty = caps + ga
    has_gap = int(rules.get("maxGap") or 0) > 0
    mid = (["gap"] + duty if rules.get("gapHard") else duty + ["gap"]) if has_gap else duty
    tail = []
    if int(rules.get("weekNobet") or 0) > 0:
        tail += ["heavyWeek", "weekLoad"]
    tail.append("dayOnly")
    if rules.get("equalizeNobet", True):
        tail.append("nobetRange")
    if rules.get("equalizeOvertime", True):
        tail += ["overtimeGroup", "overtime"]
    if rules.get("equalizeHoliday"):
        tail.append("holiday")
    if rules.get("equalizeGaps"):
        tail.append("gapBalance")
    if rules.get("spreadMesai"):
        tail.append("mesaiRuns")
    if not rules.get("equalizeWeekend"):
        tail.append("weekend")
    return head + mid + tail + ["tidy"]


def validate(model: Dict[str, Any]) -> None:
    if not isinstance(model, dict) or model.get("v") != 3:
        raise BadRequest("unsupported model version")
    D = model.get("D")
    if not isinstance(D, int) or not 28 <= D <= 31:
        raise BadRequest("D must be 28..31")
    persons = model.get("persons")
    if not isinstance(persons, list) or not 1 <= len(persons) <= MAX_PERSONS:
        raise BadRequest("persons must have 1..80 entries")
    for key in ("nDem", "mDem", "extraOK", "cN", "cM", "weekend", "holiday", "week"):
        arr = model.get(key)
        if not isinstance(arr, list) or len(arr) != D or not all(isinstance(x, int) and 0 <= x <= 100000 for x in arr):
            raise BadRequest(f"{key} must have D non-negative integers")
    for p in persons:
        if not isinstance(p, dict):
            raise BadRequest("person must be an object")
        for key in ("nOK", "mOK", "lock", "gap"):
            if not isinstance(p.get(key), str) or len(p[key]) != D:
                raise BadRequest(f"person.{key} must be a string of length D")
        for key in ("base", "fixed", "gapCarry"):
            if not isinstance(p.get(key), int) or abs(p[key]) > 1000000:
                raise BadRequest(f"person.{key} must be an integer")


class Build:
    """Bir tel modelinden CP-SAT modeli ve hedef ifadeleri."""

    def __init__(self, model: Dict[str, Any], nobet_slack: bool = False):
        validate(model)
        self.model = model
        D = self.D = model["D"]
        persons = self.persons = model["persons"]
        P = self.P = len(persons)
        self.rules = model.get("rules") or {}
        m = self.m = cp_model.CpModel()
        nDem, mDem = model["nDem"], model["mDem"]

        self.N = [[m.NewBoolVar(f"n{p}_{d}") for d in range(D)] for p in range(P)]
        self.M = [[m.NewBoolVar(f"m{p}_{d}") for d in range(D)] for p in range(P)]
        self.W = [[m.NewBoolVar(f"w{p}_{d}") for d in range(D)] for p in range(P)]
        N, M, W = self.N, self.M, self.W

        for p, ps in enumerate(persons):
            for d in range(D):
                m.Add(W[p][d] == N[p][d] + M[p][d])  # W bool → aynı gün tek görev
                lk = ps["lock"][d]
                if ps["nOK"][d] != "1":
                    m.Add(N[p][d] == 0)
                if ps["mOK"][d] != "1":
                    m.Add(M[p][d] == 0)
                if lk == "N":
                    m.Add(N[p][d] == 1)
                elif lk == "M":
                    m.Add(M[p][d] == 1)
                elif lk == "B":
                    m.Add(W[p][d] == 0)
                if d + 1 < D:
                    # Nöbet ertesi gün hiçbir görev yazılamaz (24 saat yasal dinlenme)
                    m.AddImplication(N[p][d], W[p][d + 1].Not())
            if ps.get("prevLast"):
                m.Add(W[p][0] == 0)
            if ps["fixed"] >= 0:
                m.Add(sum(N[p]) == ps["fixed"])

        # Günlük sayılar
        self.nShort = []
        self.short = []
        for d in range(D):
            duty = sum(N[p][d] for p in range(P))
            if nobet_slack:
                s = m.NewIntVar(0, nDem[d], f"ns{d}")
                m.Add(duty + s == nDem[d])
                self.nShort.append(s)
            else:
                m.Add(duty == nDem[d])
            count = sum(M[p][d] for p in range(P))
            s = m.NewIntVar(0, mDem[d], f"s{d}")
            if model["extraOK"][d]:
                m.Add(count + s >= mDem[d])
                over = m.NewBoolVar(f"over{d}")  # sayının üstüne yazıldıysa açık olamaz
                m.Add(s == 0).OnlyEnforceIf(over)
                m.Add(count <= mDem[d]).OnlyEnforceIf(over.Not())
            else:
                m.Add(count + s == mDem[d])
            self.short.append(s)

        self.eq = [p for p, ps in enumerate(persons) if ps.get("eq")]
        self.weq = [p for p, ps in enumerate(persons) if ps.get("weq")]
        self.expr: Dict[str, Any] = {}
        self._objectives()

    # -- hedefler -------------------------------------------------------
    def _squared(self, value: Any, limit: int, name: str) -> List[Any]:
        """value (0..limit) için karesine eşit doğrusal maliyet terimleri: eşit dağılım en ucuzudur."""
        steps = [self.m.NewBoolVar(f"{name}_{k}") for k in range(limit)]
        self.m.Add(value <= sum(steps))
        for k in range(1, limit):
            self.m.AddImplication(steps[k], steps[k - 1])
        return [(2 * k + 1) * y for k, y in enumerate(steps)]

    def _range(self, values: List[Any], bound: int, name: str):
        hi = self.m.NewIntVar(-bound, bound, f"hi_{name}")
        lo = self.m.NewIntVar(-bound, bound, f"lo_{name}")
        for v in values:
            self.m.Add(hi >= v)
            self.m.Add(lo <= v)
        r = self.m.NewIntVar(0, 2 * bound, f"r_{name}")
        self.m.Add(r == hi - lo)
        return r

    def _segments(self, p: int) -> List[Dict[str, Any]]:
        """Boşluk dizisi sayılabilecek gün öbekleri ('S' atlanır, 'B' keser)."""
        gap = self.persons[p]["gap"]
        out: List[Dict[str, Any]] = []
        cur: List[int] = []
        carry = self.persons[p]["gapCarry"]
        for d in range(self.D):
            c = gap[d]
            if c == "S":
                continue
            if c == "B":
                if cur:
                    out.append({"days": cur, "carry": carry})
                cur, carry = [], 0
                continue
            cur.append(d)
        if cur:
            out.append({"days": cur, "carry": carry})
        return out

    def _objectives(self) -> None:
        m, D, P, N, M, W, rules, model = self.m, self.D, self.P, self.N, self.M, self.W, self.rules, self.model
        mDem = model["mDem"]
        e = self.expr
        e["short"] = sum(self.short)

        asks = []
        for d in range(D):
            if mDem[d] <= 0:
                continue
            a = m.NewBoolVar(f"ask{d}")
            # 1 kişi eksik (ve o gün sıfıra inmiyorsa) sormadan kabul edilir
            m.Add(self.short[d] <= min(1, mDem[d] - 1) + mDem[d] * a)
            asks.append(a)
        e["shortAsk"] = sum(asks) if asks else 0

        # Gün aşırı: nöbet d ve d+2 (önceki ayın sonu dahil)
        self.ga = []
        per = []
        for p, ps in enumerate(self.persons):
            mine = []
            for d in range(D - 2):
                g = m.NewBoolVar(f"ga{p}_{d}")
                m.Add(g >= N[p][d] + N[p][d + 2] - 1)
                m.Add(g <= N[p][d])
                m.Add(g <= N[p][d + 2])
                mine.append(g)
            if ps.get("prevSecond"):
                mine.append(N[p][0])
            if ps.get("prevLast"):
                mine.append(N[p][1])
            self.ga.extend(mine)
            per.append(sum(mine) if mine else 0)
        e["gunAsiri"] = sum(self.ga) if self.ga else 0
        peak = m.NewIntVar(0, D, "gaPeak")
        for x in per:
            m.Add(peak >= x)
        e["gunAsiriPeak"] = peak

        # Uzun boşluk: izin verilenden uzun her (maxGap+1) günlük pencere
        max_gap = int(rules.get("maxGap") or 0)
        viol = []
        if max_gap > 0:
            for p in range(P):
                for seg in self._segments(p):
                    items: List[Any] = [None] * seg["carry"] + seg["days"]
                    for i in range(len(items) - max_gap):
                        window = [W[p][d] for d in items[i:i + max_gap + 1] if d is not None]
                        v = m.NewBoolVar(f"gv{p}_{i}_{seg['days'][0]}")
                        m.AddBoolOr(window + [v])
                        for w in window:
                            m.AddImplication(w, v.Not())
                        viol.append(v)
        e["gap"] = sum(viol) if viol else 0

        eq = self.eq
        if len(eq) > 1:
            e["nobetRange"] = self._range([sum(N[p]) for p in eq], D, "nb")
            nb_over = m.NewIntVar(0, D, "nbOver")
            m.AddMaxEquality(nb_over, [e["nobetRange"] - 1, 0])
            e["nobetCap"] = nb_over
            e["holiday"] = self._range([sum(N[p][d] for d in range(D) if model["holiday"][d]) for p in eq], D, "ho")
        # Hafta sonu: sayıların kareleri toplamı en az. Tam bölünmüyorsa fazlalık birer birer dağılır; az günü
        # uygun olan kişi de alabildiği kadar alır (aralık ölçüsü onu görmezden gelmeye yol açıyordu)
        if len(self.weq) > 1:
            weekend_days = [d for d in range(D) if model["weekend"][d]]
            cost = []
            for p in self.weq:
                # üst sınır: kişinin alabileceği hafta sonu günü sayısı (kanıt hızlanır)
                open_days = sum(1 for d in weekend_days if self.persons[p]["nOK"][d] == "1")
                steps = [m.NewBoolVar(f"we{p}_{k}") for k in range(open_days)]
                m.Add(sum(steps) == sum(N[p][d] for d in weekend_days))
                for k, y in enumerate(steps):
                    if k:
                        m.AddImplication(y, steps[k - 1])
                    cost.append((2 * k + 1) * y)
            e["weekend"] = sum(cost) if cost else 0

        # Haftalık düzen: nöbet tutan kişi bir haftada en çok weekMesai mesai + weekNobet nöbet. Mümkün
        # olmadığında aşım küçük parçalar hâlinde ve herkese dağıtılır (kareler toplamı)
        per_n = int(rules.get("weekNobet") or 0)
        per_m = max(0, int(rules.get("weekMesai") or 0))
        if per_n > 0 and eq:
            load = []
            heavy_all = []
            heavy_sq = []
            weeks = sorted(set(model["week"]))
            for p in eq:
                heavy = []
                for wk in weeks:
                    days = [d for d in range(D) if model["week"][d] == wk]
                    shifts = sum(M[p][d] for d in days)
                    duties = sum(N[p][d] for d in days)
                    over_m = m.NewIntVar(0, 7, f"om{p}_{wk}")
                    over_n = m.NewIntVar(0, 7, f"on{p}_{wk}")
                    m.Add(over_m >= shifts - per_m)
                    m.Add(over_n >= duties - per_n)
                    load.extend(self._squared(over_m + over_n, 10, f"wl{p}_{wk}"))
                    # Yoğun hafta: düzenden çok mesai VE aynı haftanın sonunda nöbet
                    weekend = [N[p][d] for d in days if model["weekend"][d]]
                    if weekend:
                        h = m.NewBoolVar(f"hv{p}_{wk}")
                        many = m.NewBoolVar(f"many{p}_{wk}")
                        m.Add(shifts <= per_m).OnlyEnforceIf(many.Not())
                        for x in weekend:
                            m.AddBoolOr([h, many.Not(), x.Not()])
                        heavy.append(h)
                if heavy:
                    heavy_all.extend(heavy)
                    heavy_sq.extend(self._squared(sum(heavy), len(heavy), f"hs{p}"))
            e["weekLoad"] = sum(load) if load else 0
            # Önce yoğun hafta sayısı en az, eşitlikte kişiler arasında dağıtılmış
            e["heavyWeek"] = (len(eq) * len(weeks) ** 2 + 1) * sum(heavy_all) + sum(heavy_sq) if heavy_all else 0

        bound = 1000000
        self.nets = []
        for p, ps in enumerate(self.persons):
            v = m.NewIntVar(-bound, bound, f"net{p}")
            m.Add(v == ps["base"] + sum(model["cN"][d] * N[p][d] + model["cM"][d] * M[p][d] for d in range(D)))
            self.nets.append(v)
        # Nöbet tutmayan (yalnız mesai) kişi hedefin altında kalmasın
        owed = []
        for p, ps in enumerate(self.persons):
            if not ps.get("canNobet"):
                v = m.NewIntVar(0, 2 * bound, f"owed{p}")
                m.AddMaxEquality(v, [-self.nets[p], 0])
                owed.append(v)
        e["dayOnly"] = sum(owed) if owed else 0
        e["overtime"] = self._range(self.nets, bound, "all")
        if len(eq) > 1:
            e["overtimeGroup"] = self._range([self.nets[p] for p in eq], bound, "grp")
            cap = int(rules.get("otCap") or 0)
            if cap > 0 and rules.get("equalizeOvertime", True):
                over_cap = m.NewIntVar(0, 2 * bound, "overCap")
                m.AddMaxEquality(over_cap, [e["overtimeGroup"] - cap, 0])
                e["overtimeCap"] = over_cap

        # Uzun boşluk adaleti: iki görev arasında blockLen günlük boşluğu OLMAYAN kişi sayısı en az
        block = int(rules.get("blockLen") or 4)
        if rules.get("equalizeGaps") and len(eq) > 1 and block > 0:
            without = []
            for p in eq:
                found = []
                for seg in self._segments(p):
                    days = seg["days"]
                    for i in range(1, len(days) - block):
                        window = [W[p][d] for d in days[i:i + block]]
                        z = m.NewBoolVar(f"blk{p}_{days[i]}")
                        m.AddImplication(z, W[p][days[i - 1]])
                        m.AddImplication(z, W[p][days[i + block]])
                        for w in window:
                            m.AddImplication(z, w.Not())
                        found.append(z)
                if not found:
                    continue  # yapısı gereği hiç olamaz
                none = m.NewBoolVar(f"noblk{p}")
                m.AddBoolOr(found + [none])
                without.append(none)
            e["gapBalance"] = sum(without) if without else 0

        # Mesai haftalara eşit yayılsın (9 mesainin 5'i aynı haftaya yığılmasın), 4 gün üst üste olmasın
        if rules.get("spreadMesai") and eq:
            runs = []
            squares = []
            weeks = sorted(set(model["week"]))
            for p in eq:
                lock = self.persons[p]["lock"]
                for d in range(D - 3):
                    if all(lock[d + k] == "M" for k in range(4)):
                        continue  # elle verilen günler sayılmaz
                    r = m.NewBoolVar(f"run{p}_{d}")
                    m.Add(sum(M[p][d + k] for k in range(4)) <= 3 + r)
                    runs.append(r)
                for wk in weeks:
                    free = [M[p][d] for d in range(D) if model["week"][d] == wk and lock[d] != "M"]
                    if free:
                        squares.extend(self._squared(sum(free), len(free), f"ws{p}_{wk}"))
            e["mesaiRuns"] = 4 * sum(runs) + sum(squares)

        # Küçük tercihler: nöbet–boş–mesai az olsun, gereksiz ek mesai olmasın, mesai sayıları yakın olsun
        rtm = []
        for p in range(P):
            for d in range(D - 2):
                x = m.NewBoolVar(f"rtm{p}_{d}")
                m.Add(x >= N[p][d] + M[p][d + 2] - 1)
                rtm.append(x)
        extras = sum(sum(M[p][d] for p in range(P)) + self.short[d] - mDem[d] for d in range(D))
        mrange = self._range([sum(M[p]) for p in range(P)], D, "mes")
        e["tidy"] = 10 * extras + 3 * sum(rtm) + 2 * mrange


def _solver(seconds: float, workers: int, seed: int) -> cp_model.CpSolver:
    s = cp_model.CpSolver()
    s.parameters.max_time_in_seconds = max(0.02, seconds)
    s.parameters.num_workers = workers
    s.parameters.random_seed = seed
    return s


def _is_const(x: Any) -> bool:
    return isinstance(x, int)


def metrics_of(model: Dict[str, Any], rows: List[str]) -> Dict[str, Any]:
    """Çözümden bağımsız ölçümler (kontrol ve karşılaştırma tablosu için)."""
    D = model["D"]
    persons = model["persons"]
    eq = [p for p, ps in enumerate(persons) if ps.get("eq")]
    ga_per = []
    nets = []
    for p, ps in enumerate(persons):
        row = rows[p]
        g = sum(1 for d in range(D - 2) if row[d] == "N" and row[d + 2] == "N")
        g += int(bool(ps.get("prevSecond")) and row[0] == "N") + int(bool(ps.get("prevLast")) and row[1] == "N")
        ga_per.append(g)
        nets.append(ps["base"] + sum(model["cN"][d] if row[d] == "N" else model["cM"][d] if row[d] == "M" else 0 for d in range(D)))
    spread = lambda xs: (max(xs) - min(xs)) if xs else 0
    short_days = []
    for d in range(D):
        got = sum(1 for r in rows if r[d] == "M")
        if got < model["mDem"][d]:
            short_days.append({"day": d + 1, "want": model["mDem"][d], "got": got})
    longest = 0
    max_gap = int((model.get("rules") or {}).get("maxGap") or 0)
    excess = 0
    for p, ps in enumerate(persons):
        run, real = ps["gapCarry"], 0
        for d in range(D + 1):
            c = ps["gap"][d] if d < D else "B"
            work = d < D and rows[p][d] != "."
            if c == "S" and not work:
                continue
            if work or c == "B":
                if real:
                    longest = max(longest, run)
                    if max_gap:
                        excess += max(0, run - max_gap)
                run, real = 0, 0
            else:
                run += 1
                real += 1
    cap = int((model.get("rules") or {}).get("otCap") or 0)
    group_range = spread([nets[p] for p in eq])
    block = int((model.get("rules") or {}).get("blockLen") or 4)
    without = 0
    for p in eq:
        row, gap = rows[p], persons[p]["gap"]
        text = "".join("W" if row[d] != "." else ("|" if gap[d] == "B" else "" if gap[d] == "S" else "-") for d in range(D))
        without += int(not re.search("W-{%d}(?=W)" % block, text))
    weq = [p for p, ps in enumerate(persons) if ps.get("weq")]
    weekend_counts = [sum(1 for d in range(D) if model["weekend"][d] and rows[p][d] == "N") for p in weq]
    rules = model.get("rules") or {}
    per_n, per_m = int(rules.get("weekNobet") or 0), int(rules.get("weekMesai") or 0)
    heavy_weeks, over_weeks = [], []
    for p in eq:
        heavy = over = 0
        for wk in sorted(set(model["week"])):
            days = [d for d in range(D) if model["week"][d] == wk]
            shifts = sum(rows[p][d] == "M" for d in days)
            duties = sum(rows[p][d] == "N" for d in days)
            over += int(per_n > 0 and (shifts > per_m or duties > per_n))
            heavy += int(per_n > 0 and shifts > per_m and any(model["weekend"][d] and rows[p][d] == "N" for d in days))
        heavy_weeks.append(heavy)
        over_weeks.append(over)
    return {
        "weekendCounts": weekend_counts,
        "heavyWeeks": heavy_weeks,
        "overWeeks": over_weeks,
        "noBlock": without,
        "weekendRange": spread(weekend_counts),
        "dayOnlyDeficitMin": sum(max(0, -nets[p]) for p, ps in enumerate(persons) if not ps.get("canNobet")),
        "overtimeCapExcessMin": max(0, group_range - cap) if cap else 0,
        "gunAsiri": sum(ga_per),
        "gunAsiriPeak": max(ga_per) if ga_per else 0,
        "nobetRange": spread([rows[p].count("N") for p in eq]),
        "overtimeRangeMin": spread(nets),
        "overtimeGroupRangeMin": group_range,
        "shortTotal": sum(x["want"] - x["got"] for x in short_days),
        "shortDays": short_days,
        "longestGap": longest,
        "gapExcess": excess,
        "netsMin": nets,
    }


def solve(request: Dict[str, Any]) -> Dict[str, Any]:
    """request: { model, timeMs?, order?, stopAfter?, seed?, workers? }"""
    t0 = time.monotonic()
    model = request.get("model")
    validate(model)
    total = min(MAX_TIME_MS, max(MIN_TIME_MS, int(request.get("timeMs") or 4000))) / 1000.0
    workers = int(request.get("workers") or min(8, os.cpu_count() or 2))
    seed = int(request.get("seed") or 1)
    b = Build(model)
    base = default_order(b.rules)
    asked = [k for k in (request.get("order") or []) if k in WEIGHT]
    order = asked + [k for k in base if k not in asked]
    stop_after = request.get("stopAfter")
    if stop_after in order:
        order = order[: order.index(stop_after) + 1]
    order = [k for k in order if k in b.expr and not (_is_const(b.expr[k]))]

    deadline = t0 + total
    stages: List[Dict[str, Any]] = []
    solution: Optional[Dict[str, Any]] = None
    all_proven = True
    every = [v for grid in (b.N, b.M) for row in grid for v in row]
    # Bedeli söyleyebilmek için, eşitlik kuralları devreye girmeden önce gereken en az gün aşırı (kilitlenmez):
    # gunAsiriBase = mesai sınırı ve hafta sonu eşitliği olmasaydı, gunAsiriBeforeWeekend = yalnız hafta sonu olmasaydı
    probes: Dict[str, Dict[str, Any]] = {}
    first_balance = next((k for k in order if k in ("overtimeCap", "weekend")), None)

    for i, key in enumerate(order):
        if key in ("overtimeCap", "weekend") and solution is not None and "gunAsiri" in order[i + 1:]:
            b.m.Minimize(b.expr["gunAsiri"])
            probe = _solver(min(0.6, max(0.08, (deadline - time.monotonic()) * 0.25)), workers, seed)
            status = probe.Solve(b.m)
            if status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
                found = {
                    "value": int(round(probe.ObjectiveValue())),
                    "proven": all_proven and status == cp_model.OPTIMAL,
                }
                # "Eşitlik olmasaydı" değeri yalnız ilk eşitlik adımından önce ölçülendir
                if key == first_balance:
                    probes["gunAsiriBase"] = found
                if key == "weekend":
                    probes["gunAsiriBeforeWeekend"] = found
        remaining = max(0.0, deadline - time.monotonic())
        share = remaining * WEIGHT[key] / sum(WEIGHT[k] for k in order[i:])
        # İlk çözüm bulunana kadar kalan sürenin tamamı kullanılabilir
        seconds = remaining if solution is None else min(CAP_SECONDS.get(key, remaining), max(0.08, share))
        b.m.Minimize(b.expr[key])
        solver = _solver(seconds, workers, seed)
        started = time.monotonic()
        status = solver.Solve(b.m)
        ms = int((time.monotonic() - started) * 1000)
        if status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            value = int(round(solver.ObjectiveValue()))
            all_proven = all_proven and status == cp_model.OPTIMAL
            lower = int(-(-solver.BestObjectiveBound() // 1))
            stages.append({"key": key, "value": value, "bound": min(value, lower), "proven": all_proven, "ms": ms})
            solution = {"rows": _rows(b, solver)}
            b.m.Add(b.expr[key] <= value)
            b.m.ClearHints()
            for v in every:
                b.m.AddHint(v, solver.Value(v))
        elif status == cp_model.INFEASIBLE and solution is None:
            return _infeasible(model, workers, seed, t0)
        elif solution is None:
            return {"ok": False, "reason": "timeout", "ms": _ms(t0)}
        else:
            all_proven = False
            stages.append({"key": key, "value": None, "bound": None, "proven": False, "ms": ms})

    if solution is None:
        return {"ok": False, "reason": "timeout", "ms": _ms(t0)}
    return {
        "ok": True,
        **probes,
        "rows": solution["rows"],
        "stages": stages,
        "order": order,
        "metrics": metrics_of(model, solution["rows"]),
        "ms": _ms(t0),
    }


def _ms(t0: float) -> int:
    return int((time.monotonic() - t0) * 1000)


def _rows(b: Build, solver: cp_model.CpSolver) -> List[str]:
    return [
        "".join("N" if solver.Value(b.N[p][d]) else "M" if solver.Value(b.M[p][d]) else "." for d in range(b.D))
        for p in range(b.P)
    ]


def _infeasible(model: Dict[str, Any], workers: int, seed: int, t0: float) -> Dict[str, Any]:
    """Kesin kurallar sağlanamıyor: nöbet açığını en aza indirip hangi günlerin boş kaldığını bul."""
    b = Build(model, nobet_slack=True)
    b.m.Minimize(sum(b.nShort))
    solver = _solver(2.0, workers, seed)
    status = solver.Solve(b.m)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return {"ok": False, "reason": "infeasible", "nobetShortDays": [], "ms": _ms(t0)}
    days = [
        {"day": d + 1, "need": model["nDem"][d], "available": model["nDem"][d] - solver.Value(b.nShort[d])}
        for d in range(b.D)
        if solver.Value(b.nShort[d]) > 0
    ]
    return {
        "ok": False,
        "reason": "infeasible",
        "nobetShortDays": days,
        "proven": status == cp_model.OPTIMAL,
        "ms": _ms(t0),
    }


def batch(request: Dict[str, Any]) -> Dict[str, Any]:
    """Aynı modelin küçük değişiklikleri: öneri ("şu istek kalkarsa") ve öncelik karşılaştırması.

    request: { model, variants: [{ id, model?, persons?: [{ index, person }], order?, stopAfter? }], timeMs? }
    `model` verilen değişken kendi modeliyle, `persons` verilen yalnız o kişileri değiştirerek çözülür.
    """
    model = request.get("model")
    validate(model)
    variants = request.get("variants")
    if not isinstance(variants, list) or not 1 <= len(variants) <= MAX_VARIANTS:
        raise BadRequest("variants must have 1..16 entries")
    cpu = os.cpu_count() or 2
    threads = min(len(variants), max(1, cpu // 2))
    workers = max(1, cpu // threads)

    def one(v: Dict[str, Any]) -> Dict[str, Any]:
        base = v.get("model") or model
        validate(base)
        persons = list(base["persons"])
        for change in v.get("persons") or []:
            i = change.get("index")
            if not isinstance(i, int) or not 0 <= i < len(persons):
                raise BadRequest("variant person index out of range")
            persons[i] = change.get("person")
        res = solve({
            "model": {**base, "persons": persons},
            "timeMs": request.get("timeMs") or 1500,
            "order": v.get("order"),
            "stopAfter": v.get("stopAfter"),
            "workers": workers,
        })
        out = {"id": v.get("id"), "ok": res["ok"]}
        if res["ok"]:
            out["metrics"] = {k: x for k, x in res["metrics"].items() if k not in ("netsMin",)}
            out["stages"] = res["stages"]
            for key in ("gunAsiriBase", "gunAsiriBeforeWeekend"):
                if key in res:
                    out[key] = res[key]
        return out

    with ThreadPoolExecutor(max_workers=threads) as pool:
        return {"ok": True, "results": list(pool.map(one, variants))}


def main() -> None:
    request = json.load(sys.stdin)
    fn = batch if "variants" in request else solve
    json.dump(fn(request), sys.stdout)


if __name__ == "__main__":
    main()
