import os
import torch
from fastapi import FastAPI
from pydantic import BaseModel
from transformers import AutoModelForCausalLM, AutoTokenizer
from peft import PeftConfig, PeftModel

BASE_MODEL = os.getenv("BASE_MODEL", "mistralai/Mistral-7B-Instruct-v0.2")
ADAPTER = os.getenv(
    "ADAPTER",
    "GRMenon/mental-health-mistral-7b-instructv0.2-finetuned-V2",
)
USE_4BIT = os.getenv("USE_4BIT", "false").lower() in {"1", "true", "yes"}

# Load tokenizer
TOKENIZER = AutoTokenizer.from_pretrained(
    BASE_MODEL,
    add_bos_token=True,
    trust_remote_code=True,
    padding_side="left",
)
if TOKENIZER.pad_token_id is None:
    TOKENIZER.pad_token = TOKENIZER.eos_token

# Create peft model using base_model and finetuned adapter
CONFIG = PeftConfig.from_pretrained(ADAPTER)

if torch.backends.mps.is_available():
    DEVICE = "mps"
elif torch.cuda.is_available():
    DEVICE = "cuda"
else:
    DEVICE = "cpu"

use_4bit = USE_4BIT and DEVICE == "cuda"
dtype = torch.float16 if DEVICE in {"cuda", "mps"} else torch.float32

model_kwargs = {
    "device_map": "auto" if DEVICE == "cuda" else None,
    "dtype": dtype,
}
if use_4bit:
    model_kwargs["load_in_4bit"] = True

MODEL = AutoModelForCausalLM.from_pretrained(
    CONFIG.base_model_name_or_path,
    **model_kwargs,
)
MODEL = PeftModel.from_pretrained(MODEL, ADAPTER)

if DEVICE != "cuda":
    MODEL.to(DEVICE)
MODEL.eval()

app = FastAPI()


class GenerateRequest(BaseModel):
    messages: list[dict]
    max_new_tokens: int | None = 240
    temperature: float | None = 0.4


def normalize_messages(messages: list[dict]) -> list[dict]:
    system_parts = []
    normalized: list[dict] = []

    for msg in messages:
        role = msg.get("role")
        content = (msg.get("content") or "").strip()
        if not content or role not in {"system", "user", "assistant"}:
            continue
        if role == "system":
            system_parts.append(content)
        else:
            normalized.append({"role": role, "content": content})

    merged: list[dict] = []
    for msg in normalized:
        if not merged:
            merged.append(msg)
            continue
        if merged[-1]["role"] == msg["role"]:
            merged[-1]["content"] = merged[-1]["content"] + "\n" + msg["content"]
        else:
            merged.append(msg)

    # Ensure we start with a user role if there is any non-system content.
    while merged and merged[0]["role"] == "assistant":
        merged.pop(0)

    if system_parts:
        return [{"role": "system", "content": "\n".join(system_parts)}] + merged
    return merged


@app.post("/generate")
def generate(req: GenerateRequest):
    messages = normalize_messages(req.messages)
    inputs = TOKENIZER.apply_chat_template(
        conversation=messages,
        tokenize=True,
        add_generation_prompt=True,
        return_tensors="pt",
    )
    input_ids = inputs["input_ids"].to(DEVICE)
    attention_mask = inputs["attention_mask"].to(DEVICE)
    output_ids = MODEL.generate(
        input_ids=input_ids,
        attention_mask=attention_mask,
        max_new_tokens=req.max_new_tokens or 240,
        do_sample=True,
        temperature=req.temperature or 0.4,
        pad_token_id=TOKENIZER.pad_token_id or 2,
    )
    generated_ids = output_ids[0][input_ids.shape[-1] :]
    response_text = TOKENIZER.decode(
        generated_ids.detach().cpu().numpy(), skip_special_tokens=True
    )
    return {"content": response_text.strip()}
