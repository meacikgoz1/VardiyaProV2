"""VardiyaPro Google OR-Tools CP-SAT Microservice (Google Cloud Run, scale-to-zero).

Endpoints:
  GET  /health   -> {"status": "ok", "service": "vardiyapro-ortools"}
  POST /v3/solve -> uygulamanın kullandığı sözlüksel öncelikli çözücü (lexsolver.py)
  POST /v3/batch -> aynı modelin küçük değişiklikleri (öneri ve öncelik karşılaştırması)

Ortam değişkenleri (hepsi isteğe bağlı):
  ALLOWED_ORIGINS    web istemcisi için izinli kökenler (virgülle; varsayılan "*")
  REQUIRE_AUTH=1     istekler Supabase oturumu ister (SUPABASE_URL ve SUPABASE_ANON_KEY gerekir;
                     ikisi de herkese açık değerdir, service_role KULLANILMAZ)
  POST /solve  -> Solves shift schedule with:
                  A) Unbreakable Legal Hard Constraints:
                     - 24h duty next-day mandatory rest: S24[p, d] == 1 => W[p, d+1] == 0
                     - Approved leave/request protection: L[p, d] == 1 => W[p, d] == 0
                     - Rotating/Hybrid Night -> Morning forbidden transition (11h rest)
                  B) ExtraGap[p, d] <=> (NOT W[p, d]) AND (NOT R24[p, d]) AND (NOT L[p, d])
                  C) Flexible 3-Mode Gap Rule:
                     - none: no gap constraint or penalty
                     - max_days (K): sliding window sum(ExtraGap[d..d+K]) <= K + slack (weight 10000)
                     - no_extra_gap: minimize sum(ExtraGap) with highest priority (weight 100000),
                       100% preserving R24 and L, returning diagnostics.
"""
import os
import urllib.error
import urllib.request
from typing import Any, Callable, Dict, List, Literal, Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from ortools.sat.python import cp_model
from pydantic import BaseModel, Field

import lexsolver

app = FastAPI(title="VardiyaPro OR-Tools Solver", version="3.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in os.environ.get("ALLOWED_ORIGINS", "*").split(",") if o.strip()],
    allow_methods=["GET", "POST"],
    allow_headers=["Authorization", "Content-Type"],
)


def require_user(authorization: Optional[str] = Header(default=None)) -> None:
    """REQUIRE_AUTH=1 ise belirteci Supabase'e doğrulatır (auth.getUser karşılığı)."""
    if os.environ.get("REQUIRE_AUTH") != "1":
        return
    url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    anon = os.environ.get("SUPABASE_ANON_KEY", "")
    if not url or not anon:
        raise HTTPException(status_code=500, detail="Auth is required but not configured.")
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Sign in required.")
    request = urllib.request.Request(f"{url}/auth/v1/user", headers={"Authorization": authorization, "apikey": anon})
    try:
        with urllib.request.urlopen(request, timeout=5):
            return
    except urllib.error.HTTPError as e:
        raise HTTPException(status_code=401, detail="Invalid session.") from e
    except (urllib.error.URLError, TimeoutError) as e:
        raise HTTPException(status_code=503, detail="Auth service unreachable.") from e


class GapRuleInput(BaseModel):
    mode: Literal["none", "max_days", "no_extra_gap"] = "max_days"
    maxDays: Optional[int] = Field(default=4, ge=1, le=15)


class ShiftDefInput(BaseModel):
    id: str
    code: str
    category: str  # morning | afternoon | evening | night | shift_12h_day | shift_12h_night | on_call_24h | icap | custom
    durationMinutes: int = Field(default=480, ge=0)
    requiresNextDayRest: bool = False
    isNightShift: bool = False
    dailyDemand: List[int] = Field(default_factory=list)


class PersonInput(BaseModel):
    id: str
    canNobet: bool = True
    blocked: List[bool]
    nextBlocked: List[bool] = Field(default_factory=list)
    locks: Dict[str, str] = Field(default_factory=dict)
    prevLast: bool = False
    prevSecond: bool = False
    prevLastNight: bool = False
    constMin: int = 0


class SolveRequest(BaseModel):
    D: int = Field(..., ge=1, le=31)
    persons: List[PersonInput]
    nDem: List[int] = Field(default_factory=list)
    mDem: List[int] = Field(default_factory=list)
    targetHours: List[float] = Field(default_factory=list)
    cN: List[int] = Field(default_factory=list)
    cM: List[int] = Field(default_factory=list)
    mode: str = "min"
    hardGA: bool = True
    gapRule: GapRuleInput = Field(default_factory=GapRuleInput)
    shifts: Optional[List[ShiftDefInput]] = None
    timeLimitSec: float = Field(default=10.0, ge=0.5, le=60.0)


@app.get("/health")
def health() -> Dict[str, Any]:
    return {"status": "ok", "service": "vardiyapro-ortools"}


def solve_schedule_model(req: SolveRequest) -> Dict[str, Any]:
    D = req.D
    persons = req.persons
    P = len(persons)
    if P == 0:
        raise HTTPException(status_code=400, detail="No active staff provided.")

    m = cp_model.CpModel()
    use_multi_shift = bool(req.shifts and len(req.shifts) > 0)

    W: Dict[tuple, Any] = {}
    S24: Dict[tuple, Any] = {}
    R24: Dict[tuple, Any] = {}
    ExtraGap: Dict[tuple, Any] = {}

    N: Dict[tuple, Any] = {}
    M: Dict[tuple, Any] = {}
    SH: Dict[tuple, Any] = {}

    if use_multi_shift and req.shifts:
        shifts = req.shifts
        S_count = len(shifts)
        for p in range(P):
            for d in range(D):
                W[p, d] = m.NewBoolVar(f"w_{p}_{d}")
                S24[p, d] = m.NewBoolVar(f"s24_{p}_{d}")
                for si in range(S_count):
                    SH[p, d, si] = m.NewBoolVar(f"sh_{p}_{d}_{si}")
                # At most 1 shift per day; W[p,d] == sum(SH)
                m.Add(sum(SH[p, d, si] for si in range(S_count)) <= 1)
                m.Add(W[p, d] == sum(SH[p, d, si] for si in range(S_count)))
                rest_vars = [SH[p, d, si] for si, sdef in enumerate(shifts) if sdef.requiresNextDayRest]
                if rest_vars:
                    m.Add(S24[p, d] == sum(rest_vars))
                else:
                    m.Add(S24[p, d] == 0)

        # Daily demand per shift
        for si, sdef in enumerate(shifts):
            for d in range(D):
                dem = sdef.dailyDemand[d] if d < len(sdef.dailyDemand) else 0
                m.Add(sum(SH[p, d, si] for p in range(P)) == dem)

        # Hard constraint 3: Night -> Morning forbidden (min 11h rest)
        night_indices = [si for si, sdef in enumerate(shifts) if sdef.isNightShift]
        morning_indices = [
            si for si, sdef in enumerate(shifts) if sdef.category in ("morning", "shift_12h_day")
        ]
        for p, ps in enumerate(persons):
            if ps.prevLastNight and morning_indices:
                for sm in morning_indices:
                    m.Add(SH[p, 0, sm] == 0)
            for d in range(D - 1):
                for sn in night_indices:
                    for sm in morning_indices:
                        m.Add(SH[p, d, sn] + SH[p, d + 1, sm] <= 1)
    else:
        for p in range(P):
            for d in range(D):
                N[p, d] = m.NewBoolVar(f"n_{p}_{d}")
                M[p, d] = m.NewBoolVar(f"m_{p}_{d}")
                W[p, d] = m.NewBoolVar(f"w_{p}_{d}")
                S24[p, d] = N[p, d]
                m.Add(N[p, d] + M[p, d] <= 1)
                m.Add(W[p, d] == N[p, d] + M[p, d])

        for p, ps in enumerate(persons):
            for d in range(D):
                next_blk = ps.nextBlocked[d] if d < len(ps.nextBlocked) else False
                if not ps.canNobet or next_blk:
                    m.Add(N[p, d] == 0)
                if req.hardGA and d + 2 < D:
                    m.Add(N[p, d] + N[p, d + 2] <= 1)
                lk = ps.locks.get(str(d + 1))
                if lk == "NOBET":
                    m.Add(N[p, d] == 1)
                elif lk == "MESAI":
                    m.Add(M[p, d] == 1)
                elif lk == "BOS":
                    m.Add(W[p, d] == 0)
            if req.hardGA:
                if ps.prevSecond:
                    m.Add(N[p, 0] == 0)
                if ps.prevLast and D > 1:
                    m.Add(N[p, 1] == 0)

        for d in range(D):
            n_dem = req.nDem[d] if d < len(req.nDem) else 0
            m_dem = req.mDem[d] if d < len(req.mDem) else 0
            t_hrs = req.targetHours[d] if d < len(req.targetHours) else 8.0
            m.Add(sum(N[p, d] for p in range(P)) == n_dem)
            ms = sum(M[p, d] for p in range(P))
            if req.mode == "min" and t_hrs > 0:
                m.Add(ms >= m_dem)
            else:
                m.Add(ms == m_dem)

    # A) Unbreakable Legal Hard Constraints (ALL modes)
    for p, ps in enumerate(persons):
        for d in range(D):
            # R24[p, d]: mandatory rest day after previous day's 24h duty
            R24[p, d] = m.NewBoolVar(f"r24_{p}_{d}")
            if d == 0:
                m.Add(R24[p, 0] == (1 if ps.prevLast else 0))
            else:
                m.Add(R24[p, d] == S24[p, d - 1])

            # Hard Constraint 1: S24[p, d] == 1 => W[p, d+1] == 0 (and R24[p, d] == 1 => W[p, d] == 0)
            m.Add(R24[p, d] + W[p, d] <= 1)

            # Hard Constraint 2: L[p, d] == 1 => W[p, d] == 0
            is_leave = bool(ps.blocked[d]) if d < len(ps.blocked) else False
            if is_leave:
                m.Add(W[p, d] == 0)

            # B) ExtraGap[p, d] <=> (NOT W[p, d]) AND (NOT R24[p, d]) AND (NOT L[p, d])
            ExtraGap[p, d] = m.NewBoolVar(f"eg_{p}_{d}")
            if is_leave:
                m.Add(ExtraGap[p, d] == 0)
            else:
                m.Add(W[p, d] + R24[p, d] == 0).OnlyEnforceIf(ExtraGap[p, d])
                m.Add(W[p, d] + R24[p, d] >= 1).OnlyEnforceIf(ExtraGap[p, d].Not())

    # C) 3-Mode Flexible Gap Rule
    gap_penalty_terms = []
    slack_vars = []
    gap_mode = req.gapRule.mode

    if gap_mode == "max_days":
        K = max(1, min(15, req.gapRule.maxDays or 4))
        for p in range(P):
            for d in range(0, max(0, D - K)):
                sl = m.NewIntVar(0, K + 1, f"slack_{p}_{d}")
                m.Add(sum(ExtraGap[p, t] for t in range(d, d + K + 1)) <= K + sl)
                slack_vars.append(sl)
                gap_penalty_terms.append(10000 * sl)
    elif gap_mode == "no_extra_gap":
        # Highest priority minimization of ExtraGap while keeping R24 and L strictly protected
        for p in range(P):
            for d in range(D):
                gap_penalty_terms.append(100000 * ExtraGap[p, d])
    # mode == "none": no constraints or penalties on ExtraGap

    # Overtime Equity Objective (T1)
    nets = []
    for p, ps in enumerate(persons):
        v = m.NewIntVar(-100000, 100000, f"net_{p}")
        if use_multi_shift and req.shifts:
            work_expr = sum(
                sdef.durationMinutes * SH[p, d, si]
                for d in range(D)
                for si, sdef in enumerate(req.shifts)
            )
        else:
            work_expr = sum(
                (req.cN[d] if d < len(req.cN) else 1440) * N[p, d]
                + (req.cM[d] if d < len(req.cM) else 480) * M[p, d]
                for d in range(D)
            )
        m.Add(v == ps.constMin + work_expr)
        nets.append(v)

    hi = m.NewIntVar(-100000, 100000, "hi")
    lo = m.NewIntVar(-100000, 100000, "lo")
    m.AddMaxEquality(hi, nets)
    m.AddMinEquality(lo, nets)

    m.Minimize(sum(gap_penalty_terms) + (hi - lo))

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = req.timeLimitSec
    solver.parameters.num_workers = min(4, os.cpu_count() or 2)
    status = solver.Solve(m)

    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return {"ok": False, "status": solver.StatusName(status)}

    assignments: Dict[str, Dict[str, str]] = {}
    total_extra_gap = 0
    for p, ps in enumerate(persons):
        row: Dict[str, str] = {}
        for d in range(D):
            total_extra_gap += int(solver.Value(ExtraGap[p, d]))
            if use_multi_shift and req.shifts:
                for si, sdef in enumerate(req.shifts):
                    if solver.Value(SH[p, d, si]) == 1:
                        row[str(d + 1)] = sdef.code
                        break
            else:
                if solver.Value(N[p, d]) == 1:
                    row[str(d + 1)] = "NOBET"
                elif solver.Value(M[p, d]) == 1:
                    row[str(d + 1)] = "MESAI"
                elif solver.Value(R24[p, d]) == 1:
                    row[str(d + 1)] = "DINLENME"
        assignments[ps.id] = row

    total_slack = sum(int(solver.Value(sl)) for sl in slack_vars)
    reason_if_nonzero: Optional[str] = None
    if gap_mode == "no_extra_gap" and total_extra_gap > 0:
        reason_if_nonzero = (
            f"24 saat yasal dinlenmeler korundu; mevcut personel sayısı günlük kadrodan fazla olduğu için "
            f"minimum {total_extra_gap} ekstra boş gün oluştu."
        )
    elif gap_mode == "max_days" and total_slack > 0:
        reason_if_nonzero = (
            f"En fazla {req.gapRule.maxDays or 4} gün boşluk sınırı personel fazlalığı nedeniyle "
            f"toplam {total_slack} gün esnetildi."
        )

    return {
        "ok": True,
        "status": solver.StatusName(status),
        "overtimeRangeMin": int(round(solver.Value(hi) - solver.Value(lo))),
        "assignments": assignments,
        "diagnostics": {
            "totalExtraGapDays": total_extra_gap,
            "maxGapSlackExceeded": total_slack,
            "reasonIfNonZero": reason_if_nonzero,
        },
    }


@app.post("/solve", dependencies=[Depends(require_user)])
def solve(req: SolveRequest) -> Dict[str, Any]:
    return solve_schedule_model(req)


def _run(fn: Callable[[Dict[str, Any]], Dict[str, Any]], body: Dict[str, Any]) -> Dict[str, Any]:
    try:
        return fn(body)
    except (lexsolver.BadRequest, KeyError, TypeError, ValueError, AttributeError, IndexError) as e:
        raise HTTPException(status_code=422, detail="Invalid request.") from e


@app.post("/v3/solve", dependencies=[Depends(require_user)])
def solve_v3(body: Dict[str, Any]) -> Dict[str, Any]:
    return _run(lexsolver.solve, body)


@app.post("/v3/batch", dependencies=[Depends(require_user)])
def batch_v3(body: Dict[str, Any]) -> Dict[str, Any]:
    return _run(lexsolver.batch, body)
