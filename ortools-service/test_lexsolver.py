"""Sözlüksel CP-SAT çözücü testleri (yalnız ortools gerekir):  python -m unittest test_lexsolver -v"""
import copy
import json
import os
import time
import unittest

from ortools.sat.python import cp_model

import lexsolver as L

HERE = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(HERE, "fixtures", "aralik2026.json"), encoding="utf-8") as f:
    CASES = {c["name"]: c["model"] for c in json.load(f)}
# Bağımsız modelle kanıtlanmış en az gün aşırı (testCases.ts FORCED ile aynı)
PROVEN_MIN = {"kullanici": 0, "istek-A": 2, "istek-B": 3}


def legal_errors(model, rows):
    """Çözücüden bağımsız kesin kural denetimi."""
    D, out = model["D"], []
    for p, ps in enumerate(model["persons"]):
        row = rows[p]
        for d in range(D):
            c, lk = row[d], ps["lock"][d]
            if c == "N" and ps["nOK"][d] != "1":
                out.append(f"p{p} d{d+1} nöbet yazılamaz")
            if c == "M" and ps["mOK"][d] != "1":
                out.append(f"p{p} d{d+1} mesai yazılamaz")
            if c == "N" and d + 1 < D and row[d + 1] != ".":
                out.append(f"p{p} d{d+2} dinlenme ihlali")
            if (lk == "N" and c != "N") or (lk == "M" and c != "M") or (lk == "B" and c != "."):
                out.append(f"p{p} d{d+1} kilit ihlali")
        if ps["prevLast"] and row[0] != ".":
            out.append(f"p{p} ay başı dinlenme ihlali")
        if ps["fixed"] >= 0 and row.count("N") != ps["fixed"]:
            out.append(f"p{p} sabit nöbet sayısı")
    for d in range(D):
        if sum(r[d] == "N" for r in rows) != model["nDem"][d]:
            out.append(f"d{d+1} nöbetçi sayısı")
        m = sum(r[d] == "M" for r in rows)
        if m > model["mDem"][d] and not model["extraOK"][d]:
            out.append(f"d{d+1} mesai sayısı aşıldı")
    return out


def independent_min_ga(model, short_total):
    """Çözücü modülünden bağımsız, yalnız kesin kurallarla en az gün aşırı (kanıtlı)."""
    D, P = model["D"], len(model["persons"])
    m = cp_model.CpModel()
    N = [[m.NewBoolVar("") for _ in range(D)] for _ in range(P)]
    M = [[m.NewBoolVar("") for _ in range(D)] for _ in range(P)]
    for p, ps in enumerate(model["persons"]):
        for d in range(D):
            m.AddAtMostOne([N[p][d], M[p][d]])
            if ps["nOK"][d] == "0":
                m.Add(N[p][d] == 0)
            if ps["mOK"][d] == "0":
                m.Add(M[p][d] == 0)
            if ps["lock"][d] == "N":
                m.Add(N[p][d] == 1)
            if ps["lock"][d] == "M":
                m.Add(M[p][d] == 1)
            if ps["lock"][d] == "B":
                m.Add(N[p][d] + M[p][d] == 0)
            if d + 1 < D:
                m.Add(N[p][d] + N[p][d + 1] <= 1)
                m.Add(N[p][d] + M[p][d + 1] <= 1)
        if ps["prevLast"]:
            m.Add(N[p][0] + M[p][0] == 0)
        if ps["fixed"] >= 0:
            m.Add(sum(N[p]) == ps["fixed"])
    total = 0
    for d in range(D):
        m.Add(sum(N[p][d] for p in range(P)) == model["nDem"][d])
        count = sum(M[p][d] for p in range(P))
        if model["extraOK"][d]:
            got = m.NewIntVar(0, model["mDem"][d], "")
            m.Add(got <= count)
            total += got
        else:
            m.Add(count <= model["mDem"][d])
            total += count
    m.Add(total == sum(model["mDem"]) - short_total)
    # uzun boşluk kuralı (sert): boşluk sınıfı 'S' günler atlanır, 'B' keser
    k = model["rules"]["maxGap"]
    if k and model["rules"]["gapHard"]:
        for p, ps in enumerate(model["persons"]):
            run, carry = [], ps["gapCarry"]
            for d in range(D + 1):
                c = ps["gap"][d] if d < D else "B"
                if c == "S":
                    continue
                if c == "B":
                    items = [None] * carry + run
                    for i in range(len(items) - k):
                        window = [x for x in items[i:i + k + 1] if x is not None]
                        m.Add(sum(N[p][x] + M[p][x] for x in window) >= 1)
                    run, carry = [], 0
                    continue
                run.append(d)
    ga = []
    for p, ps in enumerate(model["persons"]):
        for d in range(D - 2):
            g = m.NewBoolVar("")
            m.Add(g >= N[p][d] + N[p][d + 2] - 1)
            ga.append(g)
        if ps["prevSecond"]:
            ga.append(N[p][0])
        if ps["prevLast"]:
            ga.append(N[p][1])
    m.Minimize(sum(ga))
    s = cp_model.CpSolver()
    s.parameters.max_time_in_seconds = 30
    s.parameters.num_workers = 8
    assert s.Solve(m) == cp_model.OPTIMAL
    return int(s.ObjectiveValue())


def stage(res, key):
    return next(s for s in res["stages"] if s["key"] == key)


class TestAralik(unittest.TestCase):
    def check(self, name):
        model = CASES[name]
        t = time.monotonic()
        res = L.solve({"model": model, "timeMs": 4000})
        elapsed = time.monotonic() - t
        self.assertTrue(res["ok"], res)
        self.assertEqual(legal_errors(model, res["rows"]), [])
        self.assertLess(elapsed, 6.0)
        m = res["metrics"]
        self.assertTrue(stage(res, "gunAsiri")["proven"])
        self.assertEqual(m["gunAsiri"], independent_min_ga(model, m["shortTotal"]))
        self.assertEqual(m["gunAsiri"], PROVEN_MIN[name])
        self.assertLessEqual(m["nobetRange"], 1)
        self.assertEqual(m["gapExcess"], 0)
        return res

    def test_user_month_has_no_every_other_day_and_equal_overtime(self):
        res = self.check("kullanici")
        self.assertEqual(res["metrics"]["shortTotal"], 0)
        self.assertEqual(res["metrics"]["overtimeGroupRangeMin"], 0)

    def test_forced_two(self):
        res = self.check("istek-A")
        self.assertLessEqual(res["metrics"]["gunAsiriPeak"], 1)

    def test_forced_three(self):
        self.check("istek-B")

    def test_stage_values_match_final_schedule(self):
        res = L.solve({"model": CASES["kullanici"], "timeMs": 4000})
        m = res["metrics"]
        for key, field in (("gunAsiri", "gunAsiri"), ("nobetRange", "nobetRange"), ("overtimeGroup", "overtimeGroupRangeMin")):
            self.assertLessEqual(m[field], stage(res, key)["value"], key)


class TestOvertimeCap(unittest.TestCase):
    """Nöbet tutanlar arasındaki fazla mesai farkı bir mesaiyi (8 saat) aşmasın; gerekiyorsa gün aşırı eklenir."""

    def solve(self, name, **rules):
        model = copy.deepcopy(CASES[name])
        model["rules"].update(rules)
        res = L.solve({"model": model, "timeMs": 4000})
        self.assertTrue(res["ok"], res)
        self.assertEqual(legal_errors(model, res["rows"]), [])
        return res

    def test_cap_comes_before_every_other_day(self):
        order = L.default_order(CASES["catisma"]["rules"])
        self.assertLess(order.index("overtimeCap"), order.index("gunAsiri"))
        self.assertLess(order.index("short"), order.index("overtimeCap"))

    def test_one_more_every_other_day_keeps_the_gap_at_8_hours(self):
        res = self.solve("catisma")
        self.assertEqual((res["metrics"]["gunAsiri"], res["metrics"]["overtimeGroupRangeMin"]), (3, 480))
        self.assertEqual(res["gunAsiriBase"], {"value": 2, "proven": True})
        self.assertTrue(stage(res, "overtimeCap")["proven"])

    def test_without_equalizing_nothing_changes(self):
        res = self.solve("catisma", equalizeOvertime=False, otCap=0)
        self.assertEqual(res["metrics"]["gunAsiri"], 2)
        self.assertNotIn("overtimeCap", res["order"])
        self.assertNotIn("gunAsiriBase", res)

    def test_needed_only_for_the_gap(self):
        res = self.solve("sinir-bir")
        self.assertEqual(res["gunAsiriBase"]["value"], 0)
        self.assertEqual(res["metrics"]["gunAsiri"], 1)
        self.assertEqual(res["metrics"]["overtimeCapExcessMin"], 0)

    def test_fewer_every_other_day_first_gives_up_the_cap(self):
        res = L.solve({"model": CASES["sinir-bir"], "timeMs": 4000, "order": ["short", "shortAsk", "gap", "gunAsiri", "gunAsiriPeak"]})
        self.assertEqual(res["metrics"]["gunAsiri"], 0)
        self.assertGreater(res["metrics"]["overtimeGroupRangeMin"], 480)
        self.assertNotIn("gunAsiriBase", res)

    def test_impossible_cap_reports_the_proven_smallest_gap(self):
        res = self.solve("sinir-inemez")
        s = stage(res, "overtimeCap")
        self.assertEqual((s["value"], s["proven"]), (480, True))
        self.assertEqual(res["metrics"]["overtimeGroupRangeMin"], 960)


class TestReferenceModel(unittest.TestCase):
    """Elle yazılmış referans CP-SAT modelinin sonucu, aynı veriler uygulama girdisi olarak verildiğinde çıkmalı."""

    def test_same_numbers_as_the_hand_written_model(self):
        model = CASES["referans"]
        res = L.solve({"model": model, "timeMs": 5000})
        self.assertTrue(res["ok"])
        self.assertEqual(legal_errors(model, res["rows"]), [])
        m = res["metrics"]
        self.assertEqual([d["day"] for d in m["shortDays"]], [29, 30, 31])
        self.assertEqual(
            (m["shortTotal"], m["gunAsiri"], m["nobetRange"], m["overtimeGroupRangeMin"], m["noBlock"], m["weekendRange"], m["dayOnlyDeficitMin"]),
            (3, 3, 1, 480, 2, 1, 0),
        )
        self.assertTrue(all(s["proven"] for s in res["stages"] if s["key"] != "tidy"))
        # haftalık kural (çarşamba boş) ve adalet grupları veriden gelir
        wednesdays = (2, 9, 16, 23, 30)
        self.assertEqual("".join(res["rows"][1][d - 1] for d in wednesdays if model["persons"][1]["lock"][d - 1] == "."), "....." )
        self.assertEqual([i for i, p in enumerate(model["persons"]) if p["eq"]], [0, 1, 2, 3, 4])
        self.assertEqual([i for i, p in enumerate(model["persons"]) if p["weq"]], [0, 1, 2, 3, 4, 6])

    def test_equal_duty_counts_come_before_every_other_day(self):
        order = L.default_order(CASES["referans"]["rules"])
        self.assertLess(order.index("nobetCap"), order.index("gunAsiri"))
        self.assertLess(order.index("gunAsiri"), order.index("dayOnly"))
        self.assertLess(order.index("gapBalance"), order.index("weekend"))


def week_table(model, rows):
    """Eşitlik grubunda kişi ve hafta başına (mesai, nöbet, hafta sonu nöbeti var mı)."""
    table = []
    for p, ps in enumerate(model["persons"]):
        if not ps["eq"]:
            continue
        for wk in sorted(set(model["week"])):
            days = [d for d in range(model["D"]) if model["week"][d] == wk]
            table.append((
                sum(rows[p][d] == "M" for d in days),
                sum(rows[p][d] == "N" for d in days),
                any(model["weekend"][d] and rows[p][d] == "N" for d in days),
            ))
    return table


class TestWeekendAndWeeklyPattern(unittest.TestCase):
    """Telefonda denenen veri: hafta sonu eşitleme açık, bir kişinin alabileceği tek hafta sonu nöbeti var."""

    def solve(self, name="telefon", order=None, **rules):
        model = copy.deepcopy(CASES[name])
        model["rules"].update(rules)
        res = L.solve({"model": model, "timeMs": 5000, **({"order": order} if order else {})})
        self.assertTrue(res["ok"], res)
        self.assertEqual(legal_errors(model, res["rows"]), [])
        return model, res

    def test_leftover_weekends_are_spread_one_each_and_nobody_gets_zero(self):
        _, res = self.solve()
        m = res["metrics"]
        # 8 hafta sonu nöbeti, 1'i sabit kişide; kalan 7 → 5 kişiye 2,2,1,1,1
        self.assertEqual(sorted(m["weekendCounts"]), [1, 1, 1, 1, 2, 2])
        self.assertGreater(min(m["weekendCounts"]), 0)
        self.assertEqual((m["nobetRange"], m["overtimeGroupRangeMin"], m["shortTotal"]), (1, 480, 3))

    def test_the_cost_in_every_other_day_is_measured(self):
        _, res = self.solve()
        self.assertEqual(res["gunAsiriBeforeWeekend"], {"value": 1, "proven": True})
        self.assertEqual(res["metrics"]["gunAsiri"], 2)
        self.assertTrue(stage(res, "weekend")["proven"])

    def test_fewer_every_other_day_first_leaves_weekends_uneven(self):
        _, res = self.solve(order=["short", "shortAsk", "gap", "gunAsiri", "gunAsiriPeak"])
        self.assertEqual(res["metrics"]["gunAsiri"], 1)
        self.assertEqual(min(res["metrics"]["weekendCounts"]), 0)

    def test_switched_off_weekends_never_cost_an_every_other_day(self):
        model, res = self.solve(equalizeWeekend=False)
        order = res["order"]
        self.assertGreater(order.index("weekend"), order.index("gunAsiri"))
        self.assertEqual(res["metrics"]["gunAsiri"], 1)

    def test_heavy_weeks_are_minimised_and_counted_the_same_way(self):
        model, res = self.solve()
        heavy = sum(m > 2 and weekend for m, _n, weekend in week_table(model, res["rows"]))
        self.assertEqual(heavy, sum(res["metrics"]["heavyWeeks"]))
        self.assertTrue(stage(res, "heavyWeek")["proven"])
        self.assertLessEqual(max(res["metrics"]["heavyWeeks"]), 1)  # yoğun hafta bir kişide toplanmaz

    def test_five_day_shifts_in_one_week_are_avoided(self):
        model, res = self.solve()
        self.assertLessEqual(max(m for m, _n, _w in week_table(model, res["rows"])), 4)

    def test_the_pattern_reduces_overload_compared_with_off(self):
        model, on = self.solve()
        _, off = self.solve(weekNobet=0)
        self.assertNotIn("weekLoad", off["order"])
        self.assertNotIn("heavyWeek", off["order"])
        def excess(rows):
            return sum(max(0, m - 2) ** 2 + max(0, n - 1) ** 2 for m, n, _w in week_table(model, rows))
        self.assertLessEqual(excess(on["rows"]), excess(off["rows"]))

    def test_the_limits_are_adjustable(self):
        model, loose = self.solve(weekMesai=5, weekNobet=3)
        self.assertEqual(sum(loose["metrics"]["overWeeks"]), 0)
        self.assertEqual(sum(loose["metrics"]["heavyWeeks"]), 0)

    def test_weekly_rule_never_costs_an_every_other_day_or_requested_numbers(self):
        _, on = self.solve()
        _, off = self.solve(weekNobet=0)
        for key in ("shortTotal", "gunAsiri", "nobetRange", "overtimeGroupRangeMin"):
            self.assertEqual(on["metrics"][key], off["metrics"][key], key)

    def test_day_shift_only_staff_are_not_limited(self):
        model, res = self.solve()
        self.assertGreater(res["rows"][5].count("MMMMM"), 0)
        self.assertFalse(model["persons"][5]["eq"])


class TestOptions(unittest.TestCase):
    def test_free_mode_skips_every_other_day_stages(self):
        model = copy.deepcopy(CASES["kullanici-yalin"])
        model["rules"]["gunAsiri"] = "free"
        res = L.solve({"model": model, "timeMs": 3000})
        self.assertTrue(res["ok"])
        self.assertNotIn("gunAsiri", res["order"])

    def test_disabled_equalizers_are_not_stages(self):
        model = copy.deepcopy(CASES["kullanici-yalin"])
        model["rules"].update(equalizeNobet=False, equalizeOvertime=False)
        res = L.solve({"model": model, "timeMs": 3000})
        for key in ("nobetCap", "nobetRange", "overtime", "overtimeGroup", "gapBalance", "mesaiRuns"):
            self.assertNotIn(key, res["order"])

    def test_user_chosen_priority_goes_first(self):
        res = L.solve({"model": CASES["istek-A"], "timeMs": 4000, "order": ["nobetRange", "gunAsiri"]})
        self.assertEqual(res["order"][:2], ["nobetRange", "gunAsiri"])
        self.assertEqual(legal_errors(CASES["istek-A"], res["rows"]), [])

    def test_soft_gap_comes_after_every_other_day(self):
        rules = {"gunAsiri": "minimize", "maxGap": 4, "gapHard": False}
        order = L.default_order(rules)
        self.assertLess(order.index("gunAsiri"), order.index("gap"))
        rules["gapHard"] = True
        order = L.default_order(rules)
        self.assertLess(order.index("gap"), order.index("gunAsiri"))

    def test_unproven_when_time_is_cut_is_flagged_consistently(self):
        res = L.solve({"model": CASES["istek-B"], "timeMs": 200})
        if res["ok"]:
            proven = [s["proven"] for s in res["stages"]]
            self.assertEqual(proven, sorted(proven, reverse=True))  # bir kez kanıt koptu mu geri gelmez
        else:
            self.assertEqual(res["reason"], "timeout")


class TestBatchAndErrors(unittest.TestCase):
    def test_what_if_removing_requests_reduces_every_other_day(self):
        model = CASES["istek-A"]
        free = CASES["kullanici"]
        changes = [{"index": i, "person": free["persons"][i]} for i in range(len(model["persons"]))]
        res = L.batch({"model": model, "timeMs": 2000, "variants": [{"id": "hepsi", "persons": changes, "stopAfter": "gunAsiri"}]})
        r = res["results"][0]
        self.assertEqual(r["id"], "hepsi")
        self.assertEqual(r["metrics"]["gunAsiri"], 0)
        self.assertTrue(r["stages"][-1]["proven"])

    def test_not_enough_duty_staff_names_the_days(self):
        model = copy.deepcopy(CASES["kullanici-yalin"])
        for p in model["persons"]:
            p["nOK"] = p["nOK"][:9] + "0" + p["nOK"][10:]
        res = L.solve({"model": model, "timeMs": 2000})
        self.assertFalse(res["ok"])
        self.assertEqual(res["reason"], "infeasible")
        self.assertEqual(res["nobetShortDays"], [{"day": 10, "need": 1, "available": 0}])

    def test_request_from_the_previous_app_version_still_works(self):
        model = copy.deepcopy(CASES["kullanici-yalin"])
        for key in ("weekMesai", "weekNobet"):
            del model["rules"][key]
        res = L.solve({"model": model, "timeMs": 3000})
        self.assertTrue(res["ok"], res)
        self.assertNotIn("weekLoad", res["order"])

    def test_bad_input_is_rejected(self):
        for change in ({"v": 2}, {"D": 40}, {"persons": []}, {"nDem": [1]}):
            with self.assertRaises(L.BadRequest):
                L.solve({"model": {**CASES["kullanici"], **change}})


if __name__ == "__main__":
    unittest.main()
