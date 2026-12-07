import argparse
import os
import torch
from huggingface_hub import login
from peft import PeftModel
from transformers import AutoModelForCausalLM, AutoTokenizer


def main(args):
    hf_token = os.environ.get("HF_TOKEN", "").strip()
    if hf_token:
        login(token=hf_token)

    tokenizer = AutoTokenizer.from_pretrained(args.peft_model_path)

    # Load trên CPU với float16 để merge an toàn trên Kaggle RAM (không tràn VRAM T4)
    base_model = AutoModelForCausalLM.from_pretrained(
        args.base_model_path,
        torch_dtype=torch.float16,
        device_map="cpu",
        low_cpu_mem_usage=True,
    )

    peft_model = PeftModel.from_pretrained(base_model, args.peft_model_path)
    merged_model = peft_model.merge_and_unload()

    merged_model.save_pretrained(args.output_path, max_shard_size="2GB")
    tokenizer.save_pretrained(args.output_path)
    print(f"Merged model and tokenizer saved to {args.output_path}")

    if args.hf_repo:
        merged_model.push_to_hub(args.hf_repo, private=True)
        tokenizer.push_to_hub(args.hf_repo, private=True)
        print(f"Pushed merged model to Hugging Face Hub: {args.hf_repo}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Merge LoRA adapter into Qwen3-4B base model")
    parser.add_argument("--base_model_path", type=str, default="Qwen/Qwen3-4B")
    parser.add_argument("--peft_model_path", type=str, default="/kaggle/working/output_ckp")
    parser.add_argument("--output_path", type=str, default="/kaggle/working/merge_model")
    parser.add_argument("--hf_repo", type=str, default="")
    args = parser.parse_args()
    main(args)

