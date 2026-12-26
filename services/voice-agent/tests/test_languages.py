"""Every language the bot offers, and changing between them mid-call."""

import string

import pytest
from pipecat.frames.frames import STTUpdateSettingsFrame, TranscriptionFrame, TTSSpeakFrame, TTSUpdateSettingsFrame
from pipecat.transcriptions.language import Language as Spoken

from interview_service.agenda import AGENDA, LANGUAGES
from interview_service.engine import InterviewEngine
from interview_service.languages import LANGUAGE_STYLE, requested_language
from interview_service.phrases import PHRASES
from interview_service.phrases_regional import REGIONAL
from interview_service.produce import BY_KEY, find, fold, resolve
from interview_service.profile import FarmProfile
from interview_service.session import InterviewSession
from interview_service.voice import (
    VoiceInterviewProcessor,
    _audio_language,
    classify_confirmation,
    is_repair_request,
    sounds_unfinished,
)

from .fakes import ScriptedModel, bought, decision

SCRIPTS = {
    "bn": "ঀ-৿", "ta": "஀-௿", "te": "ఀ-౿", "mr": "ऀ-ॿ", "gu": "઀-૿",
    "kn": "ಀ-೿", "ml": "ഀ-ൿ", "pa": "਀-੿", "or": "଀-୿",
}


@pytest.mark.parametrize("language", LANGUAGES)
def test_a_language_is_complete(language):
    assert language in LANGUAGE_STYLE and _audio_language(language)
    for spec in AGENDA:
        if spec.key not in ("quantities", "confirm"):
            assert spec.question(language).count("?") == 1
    for name, fields in {
        "ask_first": {"name"}, "ask_next": {"name"}, "ask_price": {"name"}, "ask_roughly": {"name"},
        "heard_people": {"n"}, "heard_minutes": {"n"}, "heard_budget": {"n"}, "heard_buys": {"names"},
        "heard_wants": {"names"}, "heard_avoids": {"names"}, "read_back": {"body"}, "confirm_heard": {"heard"},
    }.items():
        line = getattr(PHRASES[language], name)
        assert {field for _, field, _, _ in string.Formatter().parse(line) if field} == fields
    assert all(len(line) <= 16 for line in PHRASES[language].backchannels)


@pytest.mark.parametrize("language", REGIONAL)
def test_nothing_is_written_in_another_script(language):
    """A line pasted into the wrong language would be read out as noise."""
    low, high = SCRIPTS[language].split("-")
    lines = REGIONAL[language]
    texts = [*lines["questions"].values()]
    for value in (v for k, v in lines.items() if k != "questions"):
        texts += [value] if isinstance(value, str) else value
    texts += [item.spoken_name(language) for item in BY_KEY.values()]
    for text in texts:
        bare = "".join(part for part, *_ in string.Formatter().parse(text))
        strays = {c for c in bare if c.isalpha() and not low <= c <= high}
        assert not strays, (text, strays)


@pytest.mark.parametrize("language", REGIONAL)
def test_every_food_is_known_by_the_name_the_bot_uses(language):
    for key, item in BY_KEY.items():
        assert resolve(item.spoken_name(language)).key == key


@pytest.mark.parametrize(
    "said, keys",
    [
        ("தக்காளியும் வெங்காயமும் கொத்தமல்லியும் பச்சை மிளகாயும் வாங்குவோம்", ["tomato", "onion", "dhaniya", "green_chilli"]),
        ("టమాటాలు ఉల్లిపాయలు కొత్తిమీర పుదీనా", ["tomato", "onion", "dhaniya", "pudina"]),
        ("തക്കാളിയും സവാളയും മല്ലിയിലയും", ["tomato", "onion", "dhaniya"]),
        ("ಟೊಮೆಟೊ ಈರುಳ್ಳಿ ಮೆಂತ್ಯ ಸೊಪ್ಪು", ["tomato", "onion", "methi"]),
        ("গাজর আদা আর ধনেপাতা", ["carrot", "ginger", "dhaniya"]),
        ("மல்லிகை", []),
    ],
)
def test_foods_are_found_with_their_endings_on(said, keys):
    assert [item.key for item in find(said)] == keys


def test_digits_in_any_script_are_numbers():
    assert fold("৫০ ௫ ౬ ૭ ೮ ൯ ੧ ୨ ३") == "50 5 6 7 8 9 1 2 3"


def test_a_quote_may_lack_the_ending_but_a_number_may_not_be_cut():
    profile = FarmProfile("ta")
    profile.apply(decision(items=[bought("தக்காளி")]).facts, "தக்காளியும் வாங்குவோம்")
    assert list(profile.items) == ["tomato"]
    profile.apply(decision(household_size={"value": 5, "quote": "5"}).facts, "50 ரூபாய்")
    assert profile.household_size is None


@pytest.mark.parametrize("said", ["தக்காளி வாங்கறதில்லை", "టమాటా కొనం", "ಟೊಮೆಟೊ ಬೇಡ", "തക്കാളി വേണ്ട", "টমেটো কিনি না", "टोमॅटो नको"])
def test_a_refused_food_is_left_to_the_model(said):
    assert not FarmProfile("ta").note_named_foods(decision().facts, said)


@pytest.mark.parametrize("said, meaning", [("ஆமா.", "yes"), ("కాదు", "no"), ("হ্যাঁ, ঠিক আছে", "unclear"), ("হ্যাঁ।", "yes"), ("ਨਹੀਂ", "no"), ("हो", "yes"), ("അതെ", "yes")])
def test_yes_and_no(said, meaning):
    assert classify_confirmation(said) == meaning


def test_asking_again_and_trailing_off():
    assert is_repair_request("மறுபடி சொல்லுங்க") and is_repair_request("আবার বলুন।") and is_repair_request("మళ్ళీ చెప్పండి.")
    assert sounds_unfinished("তোমার আলু আর") and sounds_unfinished("टोमॅटो आणि")


@pytest.mark.parametrize(
    "said, language",
    [
        ("Can we speak in Tamil?", "ta"), ("तमिल में बात कर सकते हैं", "ta"), ("தமிழ்ல பேசலாமா", "ta"),
        ("Hindi please", "hi"), ("తెలుగులో మాట్లాడండి", "te"), ("হিন্দিতে কথা বলুন", "hi"),
        ("My mother is Tamil", None), ("English cucumber and lettuce", None), ("Hindi or English, we speak both", None),
        ("हम चार लोग हैं", None), ("", None),
    ],
)
def test_asking_for_a_language(said, language):
    assert requested_language(said) == language


@pytest.mark.asyncio
async def test_changing_language_mid_call_keeps_what_was_heard():
    session = InterviewSession(InterviewEngine(ScriptedModel()))
    call = VoiceInterviewProcessor(session, language="en", turn_hold_seconds=0, background_turns=False)
    pushed = []

    async def capture(frame, direction=None):
        pushed.append(frame)

    call.push_frame = capture
    hinted = []
    call.on_language_change(hinted.append)
    await call.begin()
    for said in ("four of us", "Can we speak in Tamil?"):
        await call.process_frame(TranscriptionFrame(said, "raj", "now"), None)
        await call.flush_pending_turn()
    spoken = [f.text for f in pushed if isinstance(f, TTSSpeakFrame)]
    assert spoken[-1] == f"{PHRASES['ta'].switched} {AGENDA[1].question('ta')}"
    assert [f.delta.language for f in pushed if isinstance(f, (STTUpdateSettingsFrame, TTSUpdateSettingsFrame))] == [Spoken.TA_IN] * 2
    assert hinted == ["ta"] and call.language == "ta"
    state = session._driver.profile.as_state()
    assert state["householdSize"] == 4 and state["language"] == "ta"
    # The request was not taken as an answer, and cost the question nothing.
    assert session.pending_question_key == "produce" and session._driver.turns == 2


def test_their_own_word_beats_the_models_english_name():
    profile = FarmProfile("ta")
    profile.apply(decision(items=[bought("Basella", quote="பசலைக்கீரை"), bought("Kohlrabi", quote="கோ")]).facts, "பசலைக்கீரை கோ")
    assert list(profile.items) == ["palak"]


def test_an_amount_belongs_to_the_food_just_asked_about():
    said = "అర కిలో, వారానికి 2 సార్లు, ₹30"
    row = bought("Arugula", quote="అర కిలో", amount=0.5, unit="kg", times=2, spend=30)
    model = ScriptedModel(**{"ఆవాకు": decision(items=[bought("ఆవాకు")]), said: decision(items=[row])})
    session = InterviewSession(InterviewEngine(model))
    session.start("te")
    for answer in ("four of us", "ఆవాకు", said):
        session.submit_answer(answer)
    items = session._driver.profile.items
    assert list(items) == ["sarson"] and items["sarson"].grams_per_purchase == 500
