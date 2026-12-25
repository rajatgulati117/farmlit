"""Alfred answering his own questions, and the guard that stops him.

Every transcript in this file is real. They are the twenty-five Sarvam returned
during the 2026-11-29 local run, in which the laptop speakers fed back into the
microphone and the interview ran to `interview_status: completed` without the
participant saying a word. The first fifteen are Alfred's own voice. The last
ten are the room: a conversation about meeting at ten o'clock, which the
recogniser heard perfectly well once the interview had already finished with
itself.

A guard that cannot tell those two groups apart is no use. One that is too
eager eats "haan", which is how half the answers to a yes/no question arrive.
"""

import pytest
from pipecat.frames.frames import BotStartedSpeakingFrame, BotStoppedSpeakingFrame
from pipecat.processors.frame_processor import FrameDirection

from interview_service.voice import sounds_like_own_speech

from .test_voice import final_frame, make_processor
from .test_voice_delivery import spoken

# What Alfred said, that run.
QUESTIONS = [
    "Do you have any food allergies, medical diets, or firm dietary "
    "boundaries such as vegetarian eating?",
    "Are there ingredients or dishes you strongly dislike and would rather "
    "not be served?",
    "How do you like spice and tanginess in your food?",
    "Which cuisines do you love, feel neutral about, or dislike?",
    "Are there dishes you personally want every week or every month?",
    "How adventurous are you with food you have not tried before?",
    "Is there anything else about your taste or eating preferences that "
    "Alfred should remember?",
    "Thanks — I have everything I need to build this taste profile.",
]

# What came back through the microphone, verbatim from the run log.
HIS_OWN_VOICE = [
    "Do you have any",
    "Are there increments?",
    "How do you like spice and type?",
    "Are there",
    "Which cuisines",
    "Are there dishes you personally want?",
    "Is there",
    "Is there any",
    "Thanks",
    "I have",
]

def flagged(text: str) -> bool:
    return any(sounds_like_own_speech(text, said) for said in QUESTIONS)


class TestHisOwnQuestionsComingBack:
    @pytest.mark.parametrize("heard", HIS_OWN_VOICE)
    def test_it_is_recognised_as_his_own(self, heard):
        assert flagged(heard)

    def test_a_degraded_opening_still_counts(self):
        """'increments' for 'ingredients' is what a speaker through a mic does."""
        assert sounds_like_own_speech(
            "Are there increments?",
            "Are there ingredients or dishes you strongly dislike?",
        )

    def test_a_run_of_his_words_from_the_middle_counts(self):
        assert sounds_like_own_speech(
            "I have", "Thanks — I have everything I need to build this profile."
        )


class TestWhatTheParticipantSaysIsLeftAlone:
    @pytest.mark.parametrize(
        "heard",
        [
            # The room, during that run.
            "Hmm, tell me.",
            "Okay, is it still working?",
            "Okay, will meet at night.",
            "late late मिलने का सोच रहे थे 10 बजे के आस पास",
            "ਠੀਕ ਹੈ okay",
            "Wahi decide kar rahe hain, pata nahi kahin jayenge, Aadhi batayega.",
            # Real answers, from the scripted console runs.
            "I'm allergic to peanuts, quite badly.",
            "nahi, bhindi aur kaddu nahi chahiye",
            "Medium spice, nothing that burns",
            "Curd rice almost every week, and dosa on Sundays",
            "I'll try most things once",
            "Nothing really",
        ],
    )
    def test_it_is_not_mistaken_for_an_echo(self, heard):
        assert not flagged(heard)

    @pytest.mark.parametrize("heard", ["no", "yes", "none", "haan", "nahi"])
    def test_the_shortest_answers_survive(self, heard):
        """A one-word answer is the easiest thing to lose and the worst to lose.

        'no' sits inside the 'not' of half these questions and 'haan' is a
        character away from 'have'. Neither may be swallowed.
        """
        assert not flagged(heard)

    def test_reusing_the_questions_words_is_still_an_answer(self):
        """'I like spice' lines up mid-sentence, where an echo never starts."""
        assert not sounds_like_own_speech(
            "I like spice", "How do you like spice and tanginess in your food?"
        )


class TestTheGuardIsOnlyArmedWhenHeCouldBeAudible:
    @pytest.mark.asyncio
    async def test_his_own_question_is_dropped_while_he_is_speaking(self):
        processor, session, emitted = make_processor()
        await processor.begin()
        await processor.process_frame(
            BotStartedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )
        before = len(spoken(emitted))

        await processor.process_frame(
            final_frame("How many people"), FrameDirection.DOWNSTREAM
        )

        # Nothing was submitted, so Alfred has not moved on.
        assert len(spoken(emitted)) == before

    @pytest.mark.asyncio
    async def test_the_same_words_much_later_are_an_answer(self):
        """The window is what keeps this from deleting a late, honest reply."""
        processor, _session, emitted = make_processor()
        await processor.begin()
        await processor.process_frame(
            BotStartedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )
        await processor.process_frame(
            BotStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )
        processor._bot_quiet_at -= 60  # a minute of silence

        before = len(spoken(emitted))
        await processor.process_frame(
            final_frame("How many people"), FrameDirection.DOWNSTREAM
        )

        assert len(spoken(emitted)) > before

    @pytest.mark.asyncio
    async def test_a_real_interruption_is_still_heard(self):
        """The whole reason this is content-aware: barge-in must survive."""
        processor, _session, emitted = make_processor()
        await processor.begin()
        await processor.process_frame(
            BotStartedSpeakingFrame(), FrameDirection.DOWNSTREAM
        )
        before = len(spoken(emitted))

        await processor.process_frame(
            final_frame("No allergies, but I hate okra"), FrameDirection.DOWNSTREAM
        )

        assert len(spoken(emitted)) > before

    @pytest.mark.asyncio
    async def test_the_interview_cannot_complete_on_its_own_voice(self):
        """The 2026-11-29 failure, as one assertion."""
        processor, session, emitted = make_processor()
        await processor.begin()

        for _ in range(12):
            await processor.process_frame(
                BotStartedSpeakingFrame(), FrameDirection.DOWNSTREAM
            )
            spoken_now = spoken(emitted)[-1]
            # Feed his own opening words straight back, as the speakers did.
            await processor.process_frame(
                final_frame(" ".join(spoken_now.split()[:4])),
                FrameDirection.DOWNSTREAM,
            )
            await processor.process_frame(
                BotStoppedSpeakingFrame(), FrameDirection.DOWNSTREAM
            )

        assert not session.is_complete()
