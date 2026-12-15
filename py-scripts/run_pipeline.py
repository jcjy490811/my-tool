"""
一键流水线：get_refresh_token -> read_emails -> extract_codes

依次执行三个步骤，复用各脚本原有的文件约定：
  1) get_refresh_token.main()  读取 not_oauth2.txt，写入 oauth2.txt
  2) read_emails.main()        读取 oauth2.txt，写入 exported_emails.txt
  3) extract_codes.main()      读取 exported_emails.txt，写入 results.txt（email----password----code）

用法：
    python run_pipeline.py
    python run_pipeline.py --skip-token      # 跳过第一步，从已有 oauth2.txt 开始
    python run_pipeline.py --only-codes      # 只跑第三步，从已有 exported_emails.txt 开始
"""
import argparse
import os
import sys

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE_DIR)

import get_refresh_token
import read_emails
import extract_codes


def step_get_refresh_token():
    print("=" * 60)
    print("[Step 1/3] 获取 refresh token (get_refresh_token)")
    print("=" * 60)
    get_refresh_token.main()


def step_read_emails():
    print("=" * 60)
    print("[Step 2/3] 读取邮件 (read_emails)")
    print("=" * 60)
    read_emails.main()


def step_extract_codes():
    print("=" * 60)
    print("[Step 3/3] 提取验证码 (extract_codes)")
    print("=" * 60)
    extract_codes.main()


def parse_args():
    parser = argparse.ArgumentParser(description="合并执行 get_refresh_token -> read_emails -> extract_codes")
    parser.add_argument(
        "--skip-token", action="store_true",
        help="跳过第 1 步，使用已有的 oauth2.txt 直接读取邮件",
    )
    parser.add_argument(
        "--only-codes", action="store_true",
        help="只执行第 3 步，使用已有的 exported_emails.txt 提取验证码",
    )
    return parser.parse_args()


def main():
    args = parse_args()

    if args.only_codes:
        step_extract_codes()
        return

    if not args.skip_token:
        step_get_refresh_token()

    step_read_emails()
    step_extract_codes()

    print("=" * 60)
    print("全部完成！最终结果见 results.txt")
    print("=" * 60)


if __name__ == "__main__":
    main()
