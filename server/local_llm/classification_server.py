"""
Mental Health Classification Server

Uses dsuram/mistral-mental-health-lora for intent classification.
Outputs one of: Anxiety, Bipolar, Depression, Normal, Personality disorder, Stress, Suicidal

This server runs locally to reduce latency.
"""

import os
from typing import Literal

import numpy as np
import torch
from fastapi import FastAPI
from peft import PeftConfig, PeftModel
from pydantic import BaseModel
from transformers import AutoModelForCausalLM, AutoTokenizer

# Model configuration
BASE_MODEL = os.getenv("CLASS_BASE_MODEL", "mistralai/Mistral-7B-Instruct-v0.2")
ADAPTER = os.getenv("CLASS_ADAPTER", "dsuram/mistral-mental-health-lora")
USE_4BIT = os.getenv("CLASS_USE_4BIT", "false").lower() in {"1", "true", "yes"}

# Classification categories
CATEGORIES = [
    "Anxiety",
    "Bipolar",
    "Depression",
    "Normal",
    "Personality disorder",
    "Stress",
    "Suicidal",
]

# Alternative phrasings that should match each category
CATEGORY_VARIANTS = {
    "Anxiety": [
        "anxiety",
        "anxious",
        "panic",
        "nervous",
        "worried",
        "fear",
        "anxiety disorder",
    ],
    "Bipolar": ["bipolar", "bipolar disorder", "manic", "mood swings", "mania"],
    "Depression": [
        "depression",
        "depressed",
        "sad",
        "hopeless",
        "despair",
        "depressive",
    ],
    "Normal": ["normal", "healthy", "fine", "okay", "well", "stable"],
    "Personality disorder": [
        "personality disorder",
        "borderline",
        "bpd",
        "npd",
        "personality",
    ],
    "Stress": ["stress", "stressed", "overwhelmed", "burnout", "strain", "tension"],
    "Suicidal": [
        "suicidal",
        "suicide",
        "suicidal thoughts",
        "suicidal ideation",
        "end my life",
        "kill myself",
        "self-harm",
        "self harm",
        "want to die",
        "dying",
    ],
}

print("Loading classification model...")

# Device selection
if torch.backends.mps.is_available():
    DEVICE = "mps"
elif torch.cuda.is_available():
    DEVICE = "cuda"
else:
    DEVICE = "cpu"

print(f"Using device: {DEVICE}")

# Load tokenizer
TOKENIZER = AutoTokenizer.from_pretrained(
    BASE_MODEL,
    add_bos_token=True,
    trust_remote_code=True,
    padding_side="left",
)
if TOKENIZER.pad_token_id is None:
    TOKENIZER.pad_token = TOKENIZER.eos_token

# Create peft model
CONFIG = PeftConfig.from_pretrained(ADAPTER)

use_4bit = USE_4BIT and DEVICE == "cuda"
dtype = torch.float16 if DEVICE in {"cuda", "mps"} else torch.float32

model_kwargs = {
    "device_map": "auto" if DEVICE == "cuda" else None,
    "torch_dtype": dtype,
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

print("Classification model loaded!")


# Precompute embeddings for categories (using simple word embeddings approach)
# For cosine similarity matching
def get_simple_embedding(text: str) -> np.ndarray:
    """Get a simple embedding by tokenizing and averaging token IDs (normalized)."""
    tokens = TOKENIZER.encode(text.lower(), add_special_tokens=False)
    if not tokens:
        return np.zeros(100)
    # Create a sparse representation
    embedding = np.zeros(TOKENIZER.vocab_size)
    for token in tokens:
        embedding[token] = 1.0
    # Normalize
    norm = np.linalg.norm(embedding)
    if norm > 0:
        embedding = embedding / norm
    return embedding


def cosine_similarity(a: np.ndarray, b: np.ndarray) -> float:
    """Compute cosine similarity between two vectors."""
    norm_a = np.linalg.norm(a)
    norm_b = np.linalg.norm(b)
    if norm_a == 0 or norm_b == 0:
        return 0.0
    return float(np.dot(a, b) / (norm_a * norm_b))


# Precompute category embeddings
CATEGORY_EMBEDDINGS = {}
for category in CATEGORIES:
    variants = CATEGORY_VARIANTS.get(category, [category.lower()])
    # Average embedding of all variants
    embeddings = [get_simple_embedding(v) for v in variants]
    CATEGORY_EMBEDDINGS[category] = np.mean(embeddings, axis=0)


def match_category(text: str) -> tuple[str, float]:
    """Match text to nearest category using cosine similarity."""
    text_embedding = get_simple_embedding(text)

    best_category = "Normal"
    best_score = -1.0

    for category, cat_embedding in CATEGORY_EMBEDDINGS.items():
        score = cosine_similarity(text_embedding, cat_embedding)
        if score > best_score:
            best_score = score
            best_category = category

    return best_category, best_score


# FastAPI app
app = FastAPI()


class ClassifyRequest(BaseModel):
    text: str
    conversation_history: list[dict] | None = None


class ClassifyResponse(BaseModel):
    raw_output: str
    classification: str
    confidence: float
    category: Literal[
        "Anxiety",
        "Bipolar",
        "Depression",
        "Normal",
        "Personality disorder",
        "Stress",
        "Suicidal",
    ]


CLASSIFICATION_PROMPT = """You are a mental health classification assistant. Based on the user's message, classify their mental state into ONE of these categories:
- Anxiety
- Bipolar
- Depression
- Normal
- Personality disorder
- Stress
- Suicidal

Respond with ONLY the category name, nothing else.

User message: {text}

Classification:"""


@app.post("/classify", response_model=ClassifyResponse)
def classify(req: ClassifyRequest):
    """Classify user text into mental health categories."""

    # Build prompt
    prompt = CLASSIFICATION_PROMPT.format(text=req.text)

    if req.conversation_history:
        # Include recent conversation context
        context = "\n".join(
            [
                f"{msg['role']}: {msg['content']}"
                for msg in req.conversation_history[-6:]  # Last 3 exchanges
            ]
        )
        prompt = f"Recent conversation:\n{context}\n\n{prompt}"

    messages = [{"role": "user", "content": prompt}]

    inputs = TOKENIZER.apply_chat_template(
        conversation=messages,
        tokenize=True,
        add_generation_prompt=True,
        return_tensors="pt",
    )

    if isinstance(inputs, dict):
        input_ids = inputs["input_ids"].to(DEVICE)
        attention_mask = inputs.get("attention_mask", torch.ones_like(input_ids)).to(
            DEVICE
        )
    else:
        input_ids = inputs.to(DEVICE)
        attention_mask = torch.ones_like(input_ids)

    with torch.no_grad():
        output_ids = MODEL.generate(
            input_ids=input_ids,
            attention_mask=attention_mask,
            max_new_tokens=20,
            do_sample=False,  # Deterministic for classification
            pad_token_id=TOKENIZER.pad_token_id or 2,
        )

    generated_ids = output_ids[0][input_ids.shape[-1] :]
    raw_output = TOKENIZER.decode(
        generated_ids.cpu().numpy(), skip_special_tokens=True
    ).strip()

    # Use cosine similarity to match output to category
    classification, confidence = match_category(raw_output)

    return ClassifyResponse(
        raw_output=raw_output,
        classification=classification,
        confidence=confidence,
        category=classification,
    )


@app.get("/health")
def health():
    return {"status": "ok", "device": DEVICE, "model": ADAPTER}


if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("CLASS_PORT", "8082"))
    uvicorn.run(app, host="0.0.0.0", port=port)
