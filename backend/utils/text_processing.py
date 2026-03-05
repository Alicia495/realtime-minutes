import re

# Common Whisper hallucinations in Japanese
WHISPER_HALLUCINATIONS = [
    "ご視聴ありがとうございました",
    "ご視聴ありがとうございます",
    "チャンネル登録",
    "高評価",
    "ベルマーク",
    "お疲れ様でした",
    "ありがとうございました",
    "ご視聴の皆様",
    "最後までご視聴いただき",
    "視聴者の皆様",
    "ご視聴頂きありがとうございます",
    "ご覧いただきありがとうございます",
]

def clean_japanese_spaces(text: str) -> str:
    if not text:
        return text
    # Remove spaces between CJK characters (Hiragana, Katakana, Kanji, Fullwidth)
    return re.sub(r'(?<=[\u3040-\u30FF\u4E00-\u9FFF\uFF00-\uFFEF])\s+(?=[\u3040-\u30FF\u4E00-\u9FFF\uFF00-\uFFEF])', '', text)


def split_sentences(text: str) -> tuple[list[str], str]:
    if not text:
        return [], ""
    
    # First, split into individual sentences by punctuation while keeping it
    parts = re.split(r'([。！？!?])', text)
    all_sentences = []
    for i in range(0, len(parts) - 1, 2):
        all_sentences.append(parts[i] + parts[i+1])
    
    trailing = parts[-1] if len(parts) % 2 == 1 else ""
    
    finalized = []
    temp_chunk = ""
    sentence_count = 0
    
    for s in all_sentences:
        # Group sentences until we hit 3 or adding the next one exceeds 100 chars
        if temp_chunk and (len(temp_chunk) + len(s) > 100 or sentence_count >= 3):
            finalized.append(temp_chunk)
            temp_chunk = s
            sentence_count = 1
        else:
            temp_chunk += s
            sentence_count += 1
            
    # Combine remaining chunk with trailing text
    total_remaining = temp_chunk + trailing
    
    # If the combined remaining text is >= 50 chars, force split it even without punctuation
    while len(total_remaining) >= 100:
        finalized.append(total_remaining[:100])
        total_remaining = total_remaining[100:]
        
    return finalized, total_remaining


def is_hallucination(text: str, history: list) -> bool:
    """
    Detects if a segment is a likely Whisper hallucination.
    """
    if not text:
        return True
    
    clean_text = text.strip()
    
    # 1. Blacklist check
    for black in WHISPER_HALLUCINATIONS:
        if black in clean_text:
            return True
            
    # 2. Short repetition check (e.g. "はい はい はい")
    # Split by spaces or just look for repeated Japanese words
    words = clean_text.split()
    if len(words) >= 3 and len(set(words)) == 1 and len(words[0]) <= 3:
        return True
        
    # 3. Sequential identical segments (if same segment appears 3 times in a row)
    if history and len(history) >= 2:
        last_texts = [h.get("original", "") for h in history[-2:]]
        if all(t == clean_text for t in last_texts) and len(clean_text) <= 10:
            return True
            
    return False


def get_new_text(full_text: str, already_finalized: str) -> str:
    """
    Finds the truly new part of full_text by comparing it against already_finalized.
    Uses SequenceMatcher to robustly find the overlap even if the engine 
    has prepended words or modified the middle slightly.
    """
    if not already_finalized:
        return full_text
    
    # Check if it already starts with everything we finalized
    if full_text.startswith(already_finalized):
        return full_text[len(already_finalized):]
    
    # If already_finalized ends with full_text (engine corrected/shortened), no new text
    if already_finalized.endswith(full_text):
        return ""
        
    # Check for perfect suffix-prefix continuation
    max_check = min(len(already_finalized), len(full_text))
    
    for i in range(max_check, 0, -1):
        if full_text.startswith(already_finalized[-i:]):
            return full_text[i:]
            
    # If no strict suffix-prefix overlap, the engine might have prepended/modified text.
    # We find the longest common substring between the recent past and the new text.
    import difflib
    check_len = min(len(already_finalized), 200)
    prev_tail = already_finalized[-check_len:]
    
    sm = difflib.SequenceMatcher(None, prev_tail, full_text)
    match = sm.find_longest_match(0, len(prev_tail), 0, len(full_text))
    
    # If the overlap is significant (e.g., at least 5 chars), consider it an alignment point.
    # The new text is whatever comes AFTER this overlap in the new string.
    if match.size >= 5:
        match_end_in_full = match.b + match.size
        return full_text[match_end_in_full:]
            
    return full_text
