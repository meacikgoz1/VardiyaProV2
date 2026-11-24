"""Unit tests for VardiyaPro OR-Tools CP-SAT 3-Mode Gap Rule & Legal Rest Protection."""
import unittest

from server import GapRuleInput, PersonInput, ShiftDefInput, SolveRequest, solve_schedule_model


def make_persons(count: int, days: int):
    return [
        PersonInput(
            id=f"p{i+1}",
            canNobet=True,
            blocked=[False] * days,
            nextBlocked=[False] * days,
        )
        for i in range(count)
    ]


class TestOrToolsGapRules(unittest.TestCase):
    def test_1_no_extra_gap_preserves_24h_mandatory_rest(self):
        D = 10
        req = SolveRequest(
            D=D,
            persons=make_persons(5, D),
            nDem=[1] * D,
            mDem=[1] * D,
            targetHours=[8.0] * D,
            cN=[1440] * D,
            cM=[480] * D,
            mode="exact",
            hardGA=True,
            gapRule=GapRuleInput(mode="no_extra_gap"),
            timeLimitSec=5.0,
        )
        res = solve_schedule_model(req)
        self.assertTrue(res["ok"])
        for pid, row in res["assignments"].items():
            for d in range(1, D):
                if row.get(str(d)) == "NOBET":
                    self.assertEqual(row.get(str(d + 1)), "DINLENME", f"{pid} day {d+1} must be DINLENME")
        self.assertIn("diagnostics", res)

    def test_2_max_days_2_and_6_limit_extra_gaps(self):
        D = 12
        for K in (2, 6):
            req = SolveRequest(
                D=D,
                persons=make_persons(5, D),
                nDem=[1] * D,
                mDem=[2] * D,
                targetHours=[8.0] * D,
                cN=[1440] * D,
                cM=[480] * D,
                mode="min",
                hardGA=True,
                gapRule=GapRuleInput(mode="max_days", maxDays=K),
                timeLimitSec=5.0,
            )
            res = solve_schedule_model(req)
            self.assertTrue(res["ok"])
            self.assertEqual(res["diagnostics"]["maxGapSlackExceeded"], 0)

    def test_3_none_mode_solves_without_gap_constraints(self):
        D = 10
        req = SolveRequest(
            D=D,
            persons=make_persons(6, D),
            nDem=[1] * D,
            mDem=[1] * D,
            targetHours=[8.0] * D,
            cN=[1440] * D,
            cM=[480] * D,
            mode="exact",
            hardGA=True,
            gapRule=GapRuleInput(mode="none"),
            timeLimitSec=5.0,
        )
        res = solve_schedule_model(req)
        self.assertTrue(res["ok"])

    def test_4_rotating_shifts_forbid_night_to_morning_transition(self):
        D = 7
        shifts = [
            ShiftDefInput(id="sbh", code="SBH", category="morning", durationMinutes=480, isNightShift=False, dailyDemand=[1] * D),
            ShiftDefInput(id="aks", code="AKS", category="evening", durationMinutes=480, isNightShift=False, dailyDemand=[1] * D),
            ShiftDefInput(id="gce", code="GCE", category="night", durationMinutes=480, isNightShift=True, dailyDemand=[1] * D),
        ]
        req = SolveRequest(
            D=D,
            persons=make_persons(4, D),
            shifts=shifts,
            gapRule=GapRuleInput(mode="max_days", maxDays=2),
            timeLimitSec=5.0,
        )
        res = solve_schedule_model(req)
        self.assertTrue(res["ok"])
        for pid, row in res["assignments"].items():
            for d in range(1, D):
                if row.get(str(d)) == "GCE":
                    self.assertNotEqual(row.get(str(d + 1)), "SBH", f"{pid} had forbidden Night->Morning on day {d}->{d+1}")


if __name__ == "__main__":
    unittest.main()
