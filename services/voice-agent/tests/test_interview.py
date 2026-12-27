import json

import httpx
import pytest

from interview_service.agenda import AGENDA, LANGUAGES
from interview_service.engine import InterviewEngine
from interview_service.llm import MODELS, SarvamModel, inline_schema
from interview_service.models import TurnDecision
from interview_service.phrases import PHRASES
from interview_service.produce import find, fold, keyterms, resolve, to_grams
from interview_service.session import InterviewSession

from .fakes import FULL_INTERVIEW, ScriptedModel, bought, decision


def driver(language="en", seed=(), max_turns=16, **extra):
    events = []
    engine = InterviewEngine(ScriptedModel(**extra), max_turns=max_turns)
    return engine.create_turn_driver(language, seed, lambda _e, payload: events.append(payload)), events


def answer(d, text):
    asked = d.next_question().agenda_item.spec.key
    d.submit_answer(text)
    return asked


def test_the_agenda_is_the_one_raj_approved_in_order():
    d, events = driver()
    asked = [answer(d, text) for text in FULL_INTERVIEW]
    assert asked == [
        "household_size", "produce", "quantities", "preferences", "experience", "care", "budget", "confirm",
    ]
    assert d.is_complete() and events[-1]["complete"]
    state = events[-1]["state"]
    assert state["householdSize"] == 4 and state["budget"] == 5000
    assert state["experience"] == "beginner" and state["careMinutesPerDay"] == 20
    assert state["wantsToGrow"] == ["strawberry"]
    palak, aloo = state["items"]
    assert palak["weeklyGrams"] == 1000 and palak["weeklySpendInr"] == 80
    assert palak["frequency"] == "few_times_week"
    assert aloo["cropId"] is None


def test_every_update_is_json_and_small_enough_for_a_daily_message():
    names = ["palak", "methi", "lettuce", "basil", "pudina", "dhaniya", "tamatar", "hari mirch", "kheera", "baingan", "aloo", "pyaaz"]
    rows = [bought(n, amount=1, unit="kg", times=2, spend=40) for n in names]
    d, events = driver(**{", ".join(names): decision(items=rows)})
    answer(d, "four of us")
    answer(d, ", ".join(names))
    assert len(events[-1]["state"]["items"]) == len(names)
    assert len(json.dumps(events[-1], ensure_ascii=False).encode()) < 4096


def test_a_value_the_participant_did_not_say_is_dropped():
    d, _ = driver(hello=decision(household_size={"value": 6, "quote": "six people"}))
    answer(d, "hello")
    assert d.profile.household_size is None
    # Claimed as substantive, but nothing came of it, so it is asked again.
    assert d.next_question().agenda_item.spec.key == "household_size"


def test_an_unheard_question_costs_no_attempt():
    d, _ = driver()
    item = d.next_question().agenda_item
    assert d.note_question_delivery(False) and item.attempts == 0
    assert d.note_question_delivery(True) and item.attempts == 1
    d.submit_answer("four of us")
    assert item.attempts == 1


def test_a_volunteered_answer_is_not_asked_for_again():
    text = "four of us and five thousand"
    d, _ = driver(**{text: decision(
        household_size={"value": 4, "quote": "four"}, setup_budget_inr={"value": 5000, "quote": "five thousand"}
    )})
    answer(d, text)
    asked = [answer(d, t) for t in FULL_INTERVIEW[1:6]]
    assert "budget" not in asked
    assert d.next_question().agenda_item.spec.key == "confirm"


def test_a_scanned_bill_skips_the_shopping_questions():
    seed = [{"cropId": "palak", "cropName": "Spinach (Palak)", "frequency": "weekly", "weeklyGrams": 500, "weeklySpendInr": 40, "source": "bill"}]
    d, _ = driver(seed=seed)
    answer(d, "four of us")
    assert d.next_question().agenda_item.spec.key == "preferences"
    assert d.profile.as_state()["items"][0]["source"] == "bill"


def test_a_correction_is_read_back_again():
    d, _ = driver(**{"no we are five": decision(household_size={"value": 5, "quote": "five"})})
    for text in FULL_INTERVIEW[:-1]:
        answer(d, text)
    assert "4 people" in d.next_question().text
    d.submit_answer("no we are five")
    assert "5 people" in d.next_question().text
    d.submit_answer("yes that is right")
    assert d.is_complete()


def test_garbled_answers_end_the_interview_instead_of_looping():
    d, _ = driver()
    turns = 0
    while not d.is_complete():
        answer(d, "mmrgh")
        turns += 1
    assert turns <= 16


def test_only_a_vague_answer_gets_the_models_own_question():
    d, _ = driver(
        depends=decision("thin", follow_up="Roughly how many?"),
        rude=decision("thin", follow_up="How many? And who?"),
    )
    answer(d, "depends")
    assert d.next_question().text == "Roughly how many?"
    d, _ = driver(rude=decision("thin", follow_up="How many? And who?"))
    answer(d, "rude")
    assert d.next_question().text == AGENDA[0].questions["en"]


def test_late_speech_is_read_and_kept():
    d, events = driver(**{"palak and aloo and methi": decision(items=[bought("methi")])})
    answer(d, "four of us")
    answer(d, "palak and aloo")
    assert d.append_to_last_answer("and methi")
    assert {row["key"] for row in events[-1]["state"]["items"]} == {"palak", "potato", "methi"}


def test_a_failed_call_leaves_the_question_open():
    d, _ = driver()
    d.next_question()
    d.engine.model.generate = lambda *_: (_ for _ in ()).throw(RuntimeError("down"))
    with pytest.raises(RuntimeError):
        d.submit_answer("four of us")
    assert d.pending_question is not None and d.transcript == []


@pytest.mark.parametrize("language", LANGUAGES)
def test_every_language_can_be_spoken(language):
    session = InterviewSession(InterviewEngine(ScriptedModel()))
    lines = [session.start(language)] + [session.submit_answer(text) for text in FULL_INTERVIEW]
    assert lines[0].startswith(PHRASES[language].greeting) and lines[-1] == PHRASES[language].closing
    assert all(line.strip() for line in lines)
    # Every question must fit one synthesis buffer's idea of an utterance.
    assert "{" not in "".join(lines)
    assert all(len(noise) <= 16 for noise in PHRASES[language].backchannels)


def test_food_names_match_the_apps():
    assert resolve("हरा धनिया").crop_id == "dhaniya"
    assert resolve("tamatar").key == "tomato" and resolve("tamatar").crop_id == "cherry_tomato"
    assert resolve("spinnach").key == "palak" and resolve("xyz") is None
    assert [p.key for p in find("palak aur patta gobhi")] == ["palak", "cabbage"]
    assert fold("₹1,200। पाँच") == "1200 पाँच"
    assert to_grams(2, "bunch", resolve("palak")) == 500
    assert all(0 < len(keyterms(language)) <= 50 for language in LANGUAGES)


def test_the_schema_has_no_references_and_models_fall_back():
    assert "$ref" not in json.dumps(inline_schema(TurnDecision))
    used = []

    def handle(request):
        body = json.loads(request.content)
        used.append(body["model"])
        content = "{" if len(used) == 1 else decision().model_dump_json()
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})

    model = SarvamModel("test", httpx.Client(transport=httpx.MockTransport(handle)))
    assert model.generate("system", "user", TurnDecision) == decision()
    assert used == list(MODELS)


def test_an_answer_that_grows_changes_the_next_question():
    d, _ = driver(**{"palak and lettuce": decision(items=[bought("palak"), bought("lettuce")])})
    answer(d, "four of us")
    answer(d, "palak and aloo")
    first = d.next_question()
    turns = d.turns
    d.append_to_last_answer("and lettuce")
    d.reconsider()
    assert d.next_question().agenda_item.spec.key == "quantities"
    assert d.turns == turns and "Spinach" in first.text


def test_a_slow_reply_is_asked_for_twice(monkeypatch):
    import json, threading, time
    from interview_service import llm

    monkeypatch.setattr(llm, "HEDGE_AFTER_SECONDS", 0.05)
    calls, lock = [], threading.Lock()

    def handler(request):
        with lock:
            calls.append(json.loads(request.content)["model"])
            first = len(calls) == 1
        if first:
            time.sleep(0.6)
        body = decision().model_dump_json()
        return httpx.Response(200, json={"choices": [{"message": {"content": body}}]})

    model = SarvamModel("k", httpx.Client(transport=httpx.MockTransport(handler)))
    began = time.monotonic()
    model.generate("s", "u", type(decision()))
    assert calls == [MODELS[0]] * 2 and time.monotonic() - began < 0.5


def test_foods_the_model_leaves_out_of_a_list_are_kept():
    d, _ = driver(**{
        "palak and aloo and dhaniya": decision(items=[bought("palak"), bought("aloo")]),
        "palak and aloo and dhaniya nahi": decision(items=[bought("palak"), bought("aloo")]),
    })
    answer(d, "four of us")
    answer(d, "palak and aloo")
    d.next_question()
    d.append_to_last_answer("and dhaniya")
    assert "dhaniya" in d.profile.items

    d, _ = driver(**{"palak and aloo and dhaniya nahi": decision(items=[bought("palak"), bought("aloo")])})
    answer(d, "four of us")
    answer(d, "palak and aloo")
    d.next_question()
    d.append_to_last_answer("and dhaniya nahi")
    assert "dhaniya" not in d.profile.items


def test_a_correction_the_model_misses_is_not_lost():
    d, model = driver(**{"budget 6000 kar do": decision()})
    for said in FULL_INTERVIEW[:-1]:
        answer(d, said)
    assert d.next_question().agenda_item.spec.key == "confirm"
    answer(d, "budget 6000 kar do")
    assert not d.is_complete()
    assert "change" in d.next_question().text.lower() or "बदलना" in d.next_question().text
    assert d.profile.budget == 5000


def test_the_rest_of_a_list_is_kept_when_it_answers_the_next_question():
    d, _ = driver(**{"dhaniya and lettuce": decision()})
    answer(d, "four of us")
    answer(d, "palak and aloo")
    assert d.next_question().agenda_item.spec.key == "quantities"
    answer(d, "dhaniya and lettuce")
    assert {"palak", "dhaniya", "lettuce"} <= set(d.profile.items)


# --- Raj's call on 2026-12-26 ---------------------------------------------------


def up_to(d, key):
    for line in FULL_INTERVIEW:
        if d.next_question().agenda_item.spec.key == key:
            return
        answer(d, line)


def test_foods_added_at_the_read_back_are_kept_and_read_back_again():
    d, _ = driver(**{"yes, add radish too": decision(ack="Lovely additions.")})
    up_to(d, "confirm")
    answer(d, "yes, add radish too")
    assert "radish" in d.profile.items
    assert d.last_acknowledgement != "Lovely additions."
    assert "radish" in d.next_question().text.lower()
    answer(d, "yes that is right")
    assert d.is_complete()


def test_a_price_per_kilo_is_a_price_and_not_an_amount():
    d, _ = driver(**{
        "palak one kilo a week": decision(items=[bought("palak", amount=1.5, unit="kg", times=1)]),
        "palak 60-70 a kilo": decision(items=[bought("palak", amount=1, unit="kg", per_kg=65)]),
    })
    answer(d, "four of us")
    answer(d, "palak and aloo")
    answer(d, "palak one kilo a week")
    d.profile.apply(d.engine.model.answers["palak 60-70 a kilo"].facts, "palak 60-70 a kilo")
    palak = d.profile.items["palak"].as_state()
    assert (palak["weeklyGrams"], palak["weeklySpendInr"]) == (1500, 98)


def test_the_end_of_a_price_does_not_answer_what_they_want_to_grow():
    d, _ = driver(**{"20 for the palak": decision(items=[bought("palak", spend=20)])})
    up_to(d, "preferences")
    answer(d, "20 for the palak")
    assert d.next_question().agenda_item.spec.key == "preferences"


def test_late_speech_does_not_bring_back_the_same_question_word_for_word():
    d, _ = driver(**{
        "not much": decision("thin"),
        "not much but whatever it takes": decision("thin", follow_up="Roughly how many rupees?"),
    })
    up_to(d, "budget")
    answer(d, "not much")
    d.next_question()
    d.append_to_last_answer("but whatever it takes")
    d.reconsider()
    assert d.next_question().text == "Roughly how many rupees?"


def test_an_amount_with_no_food_named_goes_only_to_the_food_asked_about():
    half = [bought(name, "half a kilo", amount=0.5, unit="kg", times=2) for name in ("aloo", "palak")]
    d, _ = driver(**{"half a kilo twice a week": decision(items=half)})
    answer(d, "four of us")
    answer(d, "palak and aloo")
    answer(d, "half a kilo twice a week")
    assert d.profile.items["palak"].grams_per_purchase == 500
    assert d.profile.items["potato"].grams_per_purchase is None


@pytest.mark.parametrize("kind", ["none", "unsure"])
def test_a_stray_yes_does_not_close_the_food_question(kind):
    d, _ = driver(**{"हाँ": decision(kind)})
    answer(d, "four of us")
    assert answer(d, "हाँ") == "produce"
    assert answer(d, "palak and aloo") == "produce"
    assert d.next_question().agenda_item.spec.key == "quantities"


@pytest.mark.parametrize("kind", ["none", "unsure"])
def test_no_foods_named_twice_moves_on_without_asking_for_amounts(kind):
    d, _ = driver(**{"not sure": decision(kind)})
    answer(d, "four of us")
    assert [answer(d, "not sure") for _ in range(2)] == ["produce", "produce"]
    assert d.next_question().agenda_item.spec.key == "preferences"


def test_amounts_are_skipped_when_there_is_no_food_left_to_ask_about():
    d, _ = driver()
    answer(d, "four of us")
    d._item("produce").covered = True
    assert d.next_question().agenda_item.spec.key == "preferences"
