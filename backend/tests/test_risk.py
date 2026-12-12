"""TC-A11 / TC-A18: risk rules from Tech Spec §3.3, each in isolation, and grade bounds."""

import pytest

from app.risk import compute_risk, grade

CLEAN = {
    "buyer_defaults": 0,
    "buyer_has_repaid": True,
    "tenor_days": 30,
    "advance_bps": 8000,
    "hours_to_confirm": None,
    "supplier_age_days": 60,
}


def score_with(**overrides) -> dict:
    return compute_risk(**{**CLEAN, **overrides})


def test_TC_A11_clean_invoice_scores_100_A():
    result = score_with()
    assert result == {"score": 100, "grade": "A", "rules": [], "limitedHistory": False}


@pytest.mark.parametrize(
    ("overrides", "delta", "rule_id"),
    [
        ({"buyer_defaults": 1}, -25, "buyerDefaults"),
        ({"buyer_defaults": 2}, -50, "buyerDefaults"),
        ({"buyer_has_repaid": False}, -10, "noRepaid"),
        ({"tenor_days": 91}, -10, "tenor"),
        ({"advance_bps": 9001}, -10, "advanceRatio"),
        ({"hours_to_confirm": 73}, -5, "slowConfirm"),
        ({"supplier_age_days": 6.9}, -5, "newSupplier"),
    ],
)
def test_TC_A18_each_rule_alone_changes_score_by_its_amount(overrides, delta, rule_id):
    result = score_with(**overrides)
    assert result["score"] == 100 + delta
    assert len(result["rules"]) == 1
    rule = result["rules"][0]
    assert rule["id"] == rule_id
    assert rule["adjustment"] == delta


@pytest.mark.parametrize(
    ("overrides", "expected_score"),
    [
        ({"tenor_days": 90}, 100),  # bounds: exactly 90 days or 9000 bps do not fire
        ({"advance_bps": 9000}, 100),
        ({"hours_to_confirm": 72}, 100),
        ({"supplier_age_days": 7}, 100),
    ],
)
def test_TC_A18_rules_do_not_fire_at_their_boundaries(overrides, expected_score):
    assert score_with(**overrides)["score"] == expected_score


def test_TC_A18_grades_at_80_79_60_59():
    assert grade(80) == "A" and grade(100) == "A"
    assert grade(79) == "B"
    assert grade(60) == "B"
    assert grade(59) == "C"
    # Combinations that land exactly on the bounds: -20 -> 80 (A), -21 is impossible, -40 -> 60 (B), -41.. -> C.
    assert score_with(tenor_days=91, advance_bps=9001)["score"] == 80
    assert score_with(tenor_days=91, advance_bps=9001)["grade"] == "A"
    assert score_with(buyer_defaults=1, advance_bps=9001, hours_to_confirm=90)["score"] == 60
    assert score_with(buyer_defaults=1, advance_bps=9001, hours_to_confirm=90)["grade"] == "B"
    assert score_with(buyer_defaults=1, tenor_days=91, advance_bps=9001, hours_to_confirm=90)["score"] == 50
    assert score_with(buyer_defaults=1, tenor_days=91, advance_bps=9001, hours_to_confirm=90)["grade"] == "C"


def test_TC_A18_limited_history_flag():
    assert score_with(buyer_has_repaid=False)["limitedHistory"] is True
    assert score_with(buyer_has_repaid=False, buyer_defaults=1)["limitedHistory"] is False
    assert score_with(buyer_has_repaid=True, buyer_defaults=0)["limitedHistory"] is False
    # Explicitly defaulted but not counted via events (defaults measured from events elsewhere).
    assert score_with(buyer_has_repaid=False, buyer_has_defaulted=True)["limitedHistory"] is False
