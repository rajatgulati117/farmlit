"""A stand-in for Sarvam that understands scripted answers."""

from interview_service.models import TurnDecision


def decision(kind="substantive", ack="Noted, thank you.", follow_up="", **facts) -> TurnDecision:
    """A model reply. Only name the facts the answer contained."""
    nothing = {
        "household_size": {"value": 0, "quote": ""},
        "items": [],
        "removed_items": [],
        "wants_to_grow": [],
        "does_not_want": [],
        "experience": {"value": "unknown", "quote": ""},
        "care": {"caretaker": "", "minutes_per_day": 0, "quote": ""},
        "setup_budget_inr": {"value": 0, "quote": ""},
    }
    return TurnDecision.model_validate(
        {"facts": {**nothing, **facts}, "answer_kind": kind, "acknowledgement": ack, "follow_up_question": follow_up}
    )


def bought(name, quote=None, amount=0, unit="unknown", times=0, spend=0, per_kg=0) -> dict:
    return {
        "name": name, "amount": amount, "unit": unit, "times_per_week": times,
        "spend_inr_per_purchase": spend, "price_inr_per_kg": per_kg, "spoken_quantity": "", "quote": quote or name,
    }


ANSWERS = {
    "four of us": decision(household_size={"value": 4, "quote": "four"}),
    "palak and aloo": decision(items=[bought("palak"), bought("aloo")]),
    "palak two bunches twice a week for 40": decision(
        items=[bought("palak", amount=2, unit="bunch", times=2, spend=40)]
    ),
    "I want strawberry": decision(wants_to_grow=[{"name": "strawberry", "quote": "strawberry"}]),
    "first time": decision(experience={"value": "beginner", "quote": "first time"}),
    "mummy twenty minutes": decision(care={"caretaker": "mummy", "minutes_per_day": 20, "quote": "mummy twenty minutes"}),
    "five thousand": decision(setup_budget_inr={"value": 5000, "quote": "five thousand"}),
    "yes that is right": decision(),
}
FULL_INTERVIEW = list(ANSWERS)


class ScriptedModel:
    def __init__(self, **extra) -> None:
        self.answers = {**ANSWERS, **extra}
        self.asked: list[str] = []

    def generate(self, system, user, result_type):
        answer = user.split("LATEST answer:\n", 1)[1]
        self.asked.append(answer)
        # Anything unscripted is off-topic, as a real model would say.
        return self.answers.get(answer, decision("unintelligible", ack=""))


class AgreeableModel(ScriptedModel):
    """Accepts any unscripted answer, for tests about the call, not the interview."""

    def generate(self, system, user, result_type):
        reply = super().generate(system, user, result_type)
        return decision("none") if reply.answer_kind == "unintelligible" else reply
