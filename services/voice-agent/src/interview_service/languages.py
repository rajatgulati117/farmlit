"""The languages the bot speaks, and how a caller asks to change between them.

Every one of these is covered by Saaras v4 and Bulbul v4 Flash. The codes are
the app's; Sarvam's own code differs only for Odia.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Literal, Optional

Language = Literal["en", "hi", "hinglish", "bn", "ta", "te", "mr", "gu", "kn", "ml", "pa", "or"]
LANGUAGES: tuple[Language, ...] = (
    "en", "hi", "hinglish", "bn", "ta", "te", "mr", "gu", "kn", "ml", "pa", "or",
)

#: How the model is told to write.
LANGUAGE_STYLE: dict[Language, str] = {
    "en": "simple Indian English",
    "hi": "simple spoken Hindi in Devanagari",
    "hinglish": "everyday Hinglish: Hindi words in Devanagari, English words in Latin script",
    "bn": "everyday spoken Bengali in Bengali script",
    "ta": "everyday spoken Tamil, not literary Tamil, in Tamil script",
    "te": "everyday spoken Telugu in Telugu script",
    "mr": "everyday spoken Marathi in Devanagari",
    "gu": "everyday spoken Gujarati in Gujarati script",
    "kn": "everyday spoken Kannada in Kannada script",
    "ml": "everyday spoken Malayalam in Malayalam script",
    "pa": "everyday spoken Punjabi in Gurmukhi script",
    "or": "everyday spoken Odia in Odia script",
}

#: Each language's name as said in every other one, in any script.
_NAMES: dict[Language, str] = {
    "en": "english angrezi अंग्रेज़ी अंग्रेजी इंग्लिश इंग्रजी ইংরেজি ইংলিশ ஆங்கிலம் ஆங்கிலத்தில் இங்கிலீஷ் ఇంగ్లీష్ ఇంగ్లీషు અંગ્રેજી ઇંગ્લિશ ಇಂಗ್ಲಿಷ್ ಇಂಗ್ಲೀಷ್ ഇംഗ്ലീഷ് ਅੰਗਰੇਜ਼ੀ ਇੰਗਲਿਸ਼ ଇଂରାଜୀ ଇଂଲିଶ",
    "hi": "hindi हिंदी हिन्दी হিন্দি ஹிந்தி இந்தி హిందీ હિન્દી હિંદી ಹಿಂದಿ ഹിന്ദി ਹਿੰਦੀ ହିନ୍ଦୀ",
    "hinglish": "hinglish हिंग्लिश",
    "bn": "bengali bangla बंगाली बांग्ला বাংলা বাঙলা பெங்காலி வங்காளம் బెంగాలీ બંગાળી ಬಂಗಾಳಿ ಬೆಂಗಾಲಿ ബംഗാളി ਬੰਗਾਲੀ ବଙ୍ଗଳା",
    "ta": "tamil तमिल तमिळ তামিল தமிழ் தமிழ்ல தமிழில் தமிழிலேயே తమిళం తమిళ్ తమిళంలో તમિલ તમિળ ತಮಿಳು തമിഴ് ਤਮਿਲ ତାମିଲ",
    "te": "telugu तेलुगु तेलुगू তেলুগু தெலுங்கு తెలుగు તેલુગુ ತೆಲುಗು തെലുങ്ക് ਤੇਲਗੂ ତେଲୁଗୁ",
    "mr": "marathi मराठी মারাঠি மராத்தி మరాఠీ મરાઠી ಮರಾಠಿ മറാത്തി മറാഠി ਮਰਾਠੀ ମରାଠୀ",
    "gu": "gujarati गुजराती গুজরাটি குஜராத்தி గుజరాతీ ગુજરાતી ಗುಜರಾತಿ ഗുജറാത്തി ਗੁਜਰਾਤੀ ଗୁଜରାଟୀ",
    "kn": "kannada कन्नड़ कन्नड কন্নড় கன்னடம் கன்னடத்தில் కన్నడ కన్నడం કન્નડ ಕನ್ನಡ കന്നഡ ਕੰਨੜ କନ୍ନଡ",
    "ml": "malayalam मलयालम मल्याळम মালয়ালম மலையாளம் மலையாளத்தில் మలయాళం મલયાલમ ಮಲಯಾಳಂ ಮಲಯಾಳ മലയാളം മലയാളത്തിൽ ਮਲਿਆਲਮ ମାଲୟାଲମ",
    "pa": "punjabi panjabi पंजाबी পাঞ্জাবি பஞ்சாபி పంజాబీ પંજાબી ಪಂಜಾಬಿ പഞ്ചാബി ਪੰਜਾਬੀ ପଞ୍ଜାବୀ",
    "or": "odia oriya उड़िया ओड़िया ओडिया ওড়িয়া ஒடியா ఒడియా ఒరియా ઓડિયા ಒಡಿಯಾ ഒഡിയ ਉੜੀਆ ଓଡ଼ିଆ",
}
#: Beginnings of "speak", "talk", "language", "switch" and the like.
_SPEAKING = (
    "speak talk language switch change continue baat bol bhasha बात बोल भाषा भाषेत "
    "কথা বল ভাষা பேச மொழி மாத்த మాట్లాడ భాష మార్చ વાત બોલ ભાષા ಮಾತ ಭಾಷೆ ಬದಲ സംസാരി ഭാഷ മാറ്റ ਗੱਲ ਬੋਲ ਭਾਸ਼ਾ କଥା କୁହ ଭାଷା"
)


def fold(value: str) -> str:
    """Lowercase, unify Indian letter forms and digits, and drop punctuation."""
    text = unicodedata.normalize("NFKD", value).lower()
    text = re.sub("[\u0300-\u036f\u093c\u09bc\u0a3c\u0abc\u0b3c\u200b-\u200d]", "", text)
    text = re.sub(r"\d", lambda m: str(unicodedata.digit(m[0])), text)
    text = re.sub(r"(\d),(?=\d)", r"\1", text)
    text = re.sub(r"(?<!\d)\.|\.(?!\d)|[!-\-/:-@\[-`{-~\u0964\u0965\u2019\u2018\u201c\u201d\u20b9]", " ", text)
    return " ".join(text.split())


_BY_NAME = {fold(name): code for code, names in _NAMES.items() for name in names.split()}
_SPEAKING_STEMS = tuple(fold(word) for word in _SPEAKING.split())


def requested_language(text: str) -> Optional[Language]:
    """The language a caller asks to speak in, or None.

    Only a short remark naming one language counts, and it must either be about
    speaking or be nearly nothing but the name. "My mother is Tamil and she
    will water them every day" is an answer.
    """
    words = fold(text).split()
    if not words or len(words) > 10:
        return None
    named = {
        code
        for word in words
        for name, code in _BY_NAME.items()
        # Many of these languages glue "in" to the end of the name.
        if word == name or (not name.isascii() and len(name) >= 4 and word.startswith(name))
    }
    if len(named) != 1:
        return None
    about_speaking = any(word.startswith(_SPEAKING_STEMS) for word in words)
    return named.pop() if about_speaking or len(words) <= 2 else None
