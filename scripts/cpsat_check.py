"""Geliştirici aracı: TS çözücünün T1 (net fazla mesai aralığı) değerini CP-SAT optimumuyla karşılaştırır.

Kullanım:
    npx --yes tsx scripts/dump_instances.ts scripts/instances.json 4000
    python scripts/cpsat_check.py scripts/instances.json [zaman_sınırı_sn]

Uygulamanın kullandığı sözlüksel sıra için (örnekte "model" alanı varsa) servis modülü
`ortools-service/lexsolver.py` çalıştırılır ve telefon motorunun satırlarıyla adım adım karşılaştırılır:
    DUMP_TS=1 npx vitest run src/engines/cpsat/fixture.test.ts      (scripts/lex_instances.json yazar)
    python scripts/cpsat_check.py scripts/lex_instances.json 10

Eski (T1) örneklerde aynı kesin kısıtlar kurulur (dinlenme, engeller, nöbetin engelli güne taşmaması, kilitler,
günlük nöbet = ihtiyaç, mesai = / >= ihtiyaç ('min' modda fazlası yalnız hedef saati > 0 günlerde),
gün aşırı: TS çözümünde sert uygulandıysa burada da sert). Amaç: max(net) - min(net) dakika.
"""
import json
import os
import sys

from ortools.sat.python import cp_model

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "ortools-service"))
import lexsolver  # noqa: E402

FIELDS = (
    ("shortTotal", "eksik"), ("gunAsiri", "gün aşırı"), ("nobetRange", "nöbet farkı"),
    ("overtimeRangeMin", "mesai farkı(dk)"), ("overtimeGroupRangeMin", "grup(dk)"), ("longestGap", "en uzun boşluk"),
)


def compare_lex(data, time_limit):
    """Telefon motoru ile CP-SAT'ı aynı tel modelinde karşılaştırır. Dönüş: kural ihlali sayısı."""
    broken = 0
    for inst in data:
        model = inst["model"]
        res = lexsolver.solve({"model": model, "timeMs": int(time_limit * 1000)})
        print(f"\n{inst['name']}  (CP-SAT {res['ms']} ms)")
        if not res["ok"]:
            print("  CP-SAT çözemedi:", res["reason"])
            continue
        rows = inst["ts"].get("rows")
        ts = lexsolver.metrics_of(model, rows) if rows else None
        proven = {x["key"]: x["proven"] for x in res["stages"]}
        for key, label in FIELDS:
            a = "-" if ts is None else ts[key]
            print(f"  {label:18s} telefon={a!s:>6s}  CP-SAT={res['metrics'][key]!s:>6s}")
        print("  kanıtlı adımlar:", ", ".join(k for k, v in proven.items() if v) or "yok")
        if ts is not None:
            # Telefon motoru CP-SAT'ın kanıtladığı en azın altına inemez: inerse modeller ayrışmıştır
            if proven.get("gunAsiri") and ts["shortTotal"] == res["metrics"]["shortTotal"] and ts["gunAsiri"] < res["metrics"]["gunAsiri"]:
                print("  <-- UYUMSUZ: telefon motoru kanıtlı alt sınırın altında")
                broken += 1
    print(f"\nToplam {len(data)} örnek; model uyumsuzluğu: {broken}")
    return broken


def solve_instance(inst, time_limit):
    D = inst["D"]
    persons = inst["persons"]
    P = len(persons)
    hard_ga = inst["ts"].get("hardGA", True)  # varsayılan ayar: nöbet–boş–nöbet kesin yasak (ay başı dahil)
    m = cp_model.CpModel()
    N = {}
    M = {}
    for p in range(P):
        for d in range(D):
            N[p, d] = m.NewBoolVar(f"n{p}_{d}")
            M[p, d] = m.NewBoolVar(f"m{p}_{d}")
    for p, ps in enumerate(persons):
        for d in range(D):
            m.Add(N[p, d] + M[p, d] <= 1)
            if ps["blocked"][d]:
                m.Add(N[p, d] == 0)
                m.Add(M[p, d] == 0)
            if not ps["canNobet"] or ps["nextBlocked"][d]:
                m.Add(N[p, d] == 0)
            if d + 1 < D:  # dinlenme
                m.Add(N[p, d] + N[p, d + 1] + M[p, d + 1] <= 1)
                m.AddImplication(N[p, d], N[p, d + 1].Not())
                m.AddImplication(N[p, d], M[p, d + 1].Not())
            if hard_ga and d + 2 < D:
                m.Add(N[p, d] + N[p, d + 2] <= 1)
            lk = ps["locks"].get(str(d + 1))
            if lk == "NOBET":
                m.Add(N[p, d] == 1)
            elif lk == "MESAI":
                m.Add(M[p, d] == 1)
            elif lk == "BOS":
                m.Add(N[p, d] + M[p, d] == 0)
        if hard_ga:
            if ps["prevSecond"]:
                m.Add(N[p, 0] == 0)
            if ps["prevLast"] and D > 1:
                m.Add(N[p, 1] == 0)
    for d in range(D):
        m.Add(sum(N[p, d] for p in range(P)) == inst["nDem"][d])
        ms = sum(M[p, d] for p in range(P))
        if inst["mode"] == "min" and inst["targetHours"][d] > 0:
            m.Add(ms >= inst["mDem"][d])
        else:
            m.Add(ms == inst["mDem"][d])
    nets = []
    for p, ps in enumerate(persons):
        v = m.NewIntVar(-100000, 100000, f"net{p}")
        m.Add(v == ps["constMin"] + sum(inst["cN"][d] * N[p, d] + inst["cM"][d] * M[p, d] for d in range(D)))
        nets.append(v)
    hi = m.NewIntVar(-100000, 100000, "hi")
    lo = m.NewIntVar(-100000, 100000, "lo")
    m.AddMaxEquality(hi, nets)
    m.AddMinEquality(lo, nets)
    group = [nets[p] for p, ps in enumerate(persons) if ps["canNobet"]] or nets
    ghi = m.NewIntVar(-100000, 100000, "ghi")
    glo = m.NewIntVar(-100000, 100000, "glo")
    m.AddMaxEquality(ghi, group)
    m.AddMinEquality(glo, group)
    s = cp_model.CpSolver()
    s.parameters.max_time_in_seconds = time_limit
    s.parameters.num_workers = 8
    # Aşama 1: genel aralık
    m.Minimize(hi - lo)
    st = s.Solve(m)
    if st not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return None, s.StatusName(st)
    r1 = int(round(s.ObjectiveValue()))
    st1 = s.StatusName(st)
    # Aşama 2: genel aralık optimumda sabit, nöbetçi grubu içi aralık
    m.Add(hi - lo <= r1)
    m.Minimize(ghi - glo)
    st = s.Solve(m)
    if st not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return (r1, None), st1 + "/" + s.StatusName(st)
    return (r1, int(round(s.ObjectiveValue()))), st1 + "/" + s.StatusName(st)


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else "scripts/instances.json"
    tl = float(sys.argv[2]) if len(sys.argv) > 2 else 60.0
    data = json.load(open(path, encoding="utf-8"))
    if data and "model" in data[0]:
        sys.exit(1 if compare_lex(data, min(tl, 15.0)) else 0)
    f = lambda x: "-" if x is None else f"{x / 60:.2f}"
    print(f"{'örnek':62s} {'TS (genel, grup)':>18s} {'CP-SAT (genel, grup)':>22s}  durum")
    mismatch = 0
    worse = 0
    for inst in data:
        ts = inst["ts"]
        res, status = solve_instance(inst, tl)
        tsv = (ts["rangeMin"], ts.get("groupRangeMin")) if ts.get("ok") else (None, None)
        cpv = res if res else (None, None)
        flag = ""
        if res and not ts.get("ok"):
            flag = "  <-- UYUMSUZ: CP-SAT fizibil, TS ok:false"
            mismatch += 1
        elif res and ts.get("ok") and (tsv[0] > cpv[0] or (cpv[1] is not None and tsv[1] > cpv[1] and tsv[0] == cpv[0])):
            flag = "  <-- TS T1 daha kötü"
            worse += 1
        print(f"{inst['name'][:62]:62s} {f(tsv[0]) + ', ' + f(tsv[1]):>18s} {f(cpv[0]) + ', ' + f(cpv[1]):>22s}  {status}{flag}")
    print(f"\nToplam {len(data)} örnek; fizibilite uyumsuzluğu: {mismatch}; T1 daha kötü: {worse}")


if __name__ == "__main__":
    main()