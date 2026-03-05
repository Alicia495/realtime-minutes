import logging
import asyncio
import litellm

logger = logging.getLogger(__name__)


async def generate_minutes_task(req, prompt: str) -> dict:
    """
    Generates minutes using LiteLLM to route the request to a local/external Ollama instance.
    """
    try:
        response = await litellm.acompletion(
            model=req.model,
            messages=[{"role": "user", "content": prompt}],
            api_base=req.ollama_url,
        )
        minutes = response.choices[0].message.content
        return {"status": "success", "minutes": minutes}
    except Exception as e:
        logger.error(f"Generate minutes error: {e}")
        return {"status": "error", "message": str(e)}


async def correct_line_async(
    line_index: int, original_text: str, config: dict, completed_lines: list, send_queue: asyncio.Queue, engine: str
):
    """
    Corrects a single line of transcription using LLM.
    Updates the completed_lines list and pushes to the send_queue.
    """
    try:
        prompt = config["correction_template"].replace("{text}", original_text)
        response = await litellm.acompletion(
            model=config["model"],
            messages=[{"role": "user", "content": prompt}],
            api_base=config["ollama_url"],
        )
        corrected_text = response.choices[0].message.content.strip()

        # Engine specific update logic
        if line_index < len(completed_lines):
            # For Whisper, check original text guard
            if engine == "whisper" and completed_lines[line_index].get("original") != original_text:
                return

            completed_lines[line_index]["text"] = corrected_text
            completed_lines[line_index]["is_correcting"] = False
            completed_lines[line_index]["is_corrected"] = True

            # Send differential update
            await send_queue.put(
                {"type": "line_update", "index": line_index, "line": completed_lines[line_index], "engine": engine}
            )

    except asyncio.CancelledError:
        raise
    except Exception as e:
        logger.error(f"Error correcting line {line_index}: {e}")
        if line_index < len(completed_lines):
            completed_lines[line_index]["is_correcting"] = False
            # Send differential update (just to reset correcting flag)
            await send_queue.put(
                {"type": "line_update", "index": line_index, "line": completed_lines[line_index], "engine": engine}
            )
