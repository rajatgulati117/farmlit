"""Every fixed line the bot can say, and the words it treats specially."""

from __future__ import annotations

from dataclasses import dataclass

from .agenda import Language


@dataclass(frozen=True)
class Phrases:
    greeting: str
    closing: str
    start_failure: str
    still_preparing: str
    recogniser_failure: str
    pipeline_failure: str
    turn_failure: str
    #: Must contain {heard}
    confirm_heard: str
    say_again: str
    yes_or_no: str
    #: Said before repeating a question nobody answered
    nudge: str
    #: After an amount or a price
    short_reactions: tuple[str, ...]
    no_problem: str
    #: A correction that was heard but not understood
    what_to_change: str
    #: Short noises that promise nothing; 16 characters at most
    backchannels: tuple[str, ...]


PHRASES: dict[Language, Phrases] = {
    "en": Phrases(
        greeting="Namaste! I'm Farmlit. Let's plan your balcony garden.",
        closing="Thank you! Your farm plans are ready to look at.",
        start_failure="Sorry, I can't start just now. Please try again in a few minutes.",
        still_preparing="Just a few seconds, please.",
        recogniser_failure="Sorry, I can't hear you any more. Please try again in a few minutes.",
        pipeline_failure="Sorry, something went wrong on my side. Please try again in a few minutes.",
        turn_failure="Sorry, I lost that for a moment.",
        confirm_heard="I heard: {heard}. Is that right?",
        say_again="Sorry about that. Please say it again.",
        yes_or_no="Please say yes or no.",
        nudge="No hurry, take your time.",
        short_reactions=("Okay.", "Got it.", "Alright."),
        no_problem="No problem.",
        what_to_change="Sorry, what should I change, and to what?",
        backchannels=("Mm-hm.", "Okay.", "Right.", "I see."),
    ),
    "hi": Phrases(
        greeting="नमस्ते! मैं फार्मलिट हूँ। चलिए आपकी बालकनी का बगीचा प्लान करते हैं।",
        closing="धन्यवाद! आपके प्लान तैयार हैं, देख लीजिए।",
        start_failure="माफ़ कीजिए, अभी शुरू नहीं हो पा रहा। कुछ मिनट बाद फिर कोशिश कीजिए।",
        still_preparing="बस कुछ सेकंड दीजिए।",
        recogniser_failure="माफ़ कीजिए, अब आपकी आवाज़ नहीं आ रही। कुछ मिनट बाद फिर कोशिश कीजिए।",
        pipeline_failure="माफ़ कीजिए, मेरी तरफ़ कुछ गड़बड़ हो गई। कुछ मिनट बाद फिर कोशिश कीजिए।",
        turn_failure="माफ़ कीजिए, एक पल के लिए बात छूट गई।",
        confirm_heard="मैंने सुना: {heard}। क्या यह सही है?",
        say_again="माफ़ कीजिए। एक बार फिर बताइए।",
        yes_or_no="कृपया हाँ या नहीं कहिए।",
        nudge="कोई जल्दी नहीं, आराम से बताइए।",
        short_reactions=("ठीक है।", "अच्छा।", "जी, ठीक।"),
        no_problem="कोई बात नहीं।",
        what_to_change="Sorry, क्या बदलना है, और कितना करना है?",
        backchannels=("हम्म।", "अच्छा।", "जी।", "ठीक है।"),
    ),
    "hinglish": Phrases(
        greeting="नमस्ते! मैं Farmlit हूँ। चलिए आपका balcony garden plan करते हैं।",
        closing="Thank you! आपके farm plans ready हैं, देख लीजिए।",
        start_failure="Sorry, अभी start नहीं हो पा रहा। कुछ minutes बाद फिर try कीजिए।",
        still_preparing="बस कुछ seconds दीजिए।",
        recogniser_failure="Sorry, अब आपकी आवाज़ नहीं आ रही। कुछ minutes बाद फिर try कीजिए।",
        pipeline_failure="Sorry, मेरी side पे कुछ problem हो गई। कुछ minutes बाद फिर try कीजिए।",
        turn_failure="Sorry, एक second के लिए बात miss हो गई।",
        confirm_heard="मैंने सुना: {heard}। क्या ये सही है?",
        say_again="Sorry। एक बार फिर बताइए।",
        yes_or_no="Please हाँ या नहीं बोलिए।",
        nudge="कोई जल्दी नहीं, आराम से बताइए।",
        short_reactions=("ठीक है।", "अच्छा।", "जी, ठीक।"),
        no_problem="कोई बात नहीं।",
        what_to_change="Sorry, क्या बदलना है, और कितना करना है?",
        backchannels=("हम्म।", "अच्छा।", "जी।", "Okay।"),
    ),
}

#: Whole utterances that ask to hear the question again.
REPAIR_UTTERANCES = {
    "क्या", "फिर से", "दोबारा", "दुबारा", "फिर से बोलिए", "फिर से बताइए", "एक बार और", "क्या कहा", "सॉरी",
    "क्या बोला", "phir se boliye", "phir se bolo", "ek baar aur", "dubara", "kya kaha", "kya bola", "repeat karo",
    "repeat kijiye", "repeat कीजिए", "repeat करो",
}
FILLERS = {"हम्म", "उम", "अं", "आं", "ऊं"}
YES = {"हां", "हाँ", "जी", "जी हां", "जी हाँ", "सही", "सही है", "ठीक है", "बिल्कुल", "ji", "ji haan", "sahi hai", "theek hai", "bilkul"}
NO = {"नहीं", "ना", "जी नहीं", "गलत", "galat", "ji nahi"}
