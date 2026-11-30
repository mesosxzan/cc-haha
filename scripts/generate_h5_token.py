#!/usr/bin/env python3
"""生成 H5 访问 token 并写入 settings.json 的 h5Access 字段。

格式与 src/server/services/h5AccessService.ts 的 createToken() 一致：
h5_ + base64url(randomBytes(32))（无 padding）。

写入位置：$CLAUDE_CONFIG_DIR/cc-haha/settings.json（默认 ~/.claude/cc-haha/settings.json）。
只增量更新 h5Access 的 token/tokenHash/tokenPreview（可选 --enable 置 enabled=true），
保留文件中其他未知字段。建议先停止桌面端/服务再运行，避免并发写覆盖。

用法：
  python3 scripts/generate_h5_token.py           # 生成并写入（保留 enabled 现状）
  python3 scripts/generate_h5_token.py --enable  # 同时开启 H5 访问
  python3 scripts/generate_h5_token.py --dry-run # 只打印，不写入
"""

import argparse
import base64
import hashlib
import json
import os
import secrets
import sys
import tempfile
from pathlib import Path


def create_token() -> str:
    # Node 的 toString('base64url') 不带 '=' padding，这里去掉以保持一致
    return 'h5_' + base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b'=').decode('ascii')


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode('utf-8')).hexdigest()


def create_token_preview(token: str) -> str:
    return f'{token[:7]}...{token[-4:]}'


def settings_path() -> Path:
    config_dir = os.environ.get('CLAUDE_CONFIG_DIR') or str(Path.home() / '.claude')
    return Path(config_dir) / 'cc-haha' / 'settings.json'


def main() -> None:
    parser = argparse.ArgumentParser(description='生成 H5 token 并写入 settings.json')
    parser.add_argument('--enable', action='store_true', help='同时将 h5Access.enabled 置为 true')
    parser.add_argument('--dry-run', action='store_true', help='只打印结果，不写入文件')
    args = parser.parse_args()

    path = settings_path()
    settings: dict = {}
    if path.exists():
        try:
            settings = json.loads(path.read_text(encoding='utf-8'))
        except (json.JSONDecodeError, UnicodeDecodeError) as e:
            sys.exit(f'错误：{path} 不是合法 JSON（{e}），为避免破坏数据不做写入。')
        if not isinstance(settings, dict):
            sys.exit(f'错误：{path} 顶层不是 JSON 对象，不做写入。')

    h5_access = settings.get('h5Access')
    if not isinstance(h5_access, dict):
        h5_access = {}

    token = create_token()
    h5_access['token'] = token
    h5_access['tokenHash'] = hash_token(token)
    h5_access['tokenPreview'] = create_token_preview(token)
    if args.enable:
        h5_access['enabled'] = True
    settings['h5Access'] = h5_access

    print(f'token:        {token}')
    print(f'tokenHash:    {h5_access["tokenHash"]}')
    print(f'tokenPreview: {h5_access["tokenPreview"]}')
    print(f'enabled:      {h5_access.get("enabled", False)}')

    if args.dry_run:
        print(f'\n[dry-run] 未写入 {path}')
        return

    path.parent.mkdir(parents=True, exist_ok=True)
    # 同目录临时文件 + 原子替换，避免写一半损坏 settings.json
    fd, tmp_path = tempfile.mkstemp(dir=path.parent, prefix='.settings-', suffix='.tmp')
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            json.dump(settings, f, indent=2, ensure_ascii=False)
            f.write('\n')
        os.replace(tmp_path, path)
    except BaseException:
        os.unlink(tmp_path)
        raise

    print(f'\n已写入 {path}（其余字段保持不变）。重启桌面端/服务后生效。')


if __name__ == '__main__':
    main()
