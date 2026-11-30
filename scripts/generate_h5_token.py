#!/usr/bin/env python3
"""生成 H5 访问 token，格式与 src/server/services/h5AccessService.ts 的 createToken() 一致：
h5_ + base64url(randomBytes(32))（无 padding），并输出对应的 tokenHash / tokenPreview。

仅打印结果，不写入 ~/.claude/cc-haha/settings.json；如需固定自定义 token，
可自行把输出的 h5Access 字段合并进该文件（服务端会以明文 token 为准重新派生 hash/preview）。
"""

import base64
import hashlib
import json
import secrets


def create_token() -> str:
    # Node 的 toString('base64url') 不带 '=' padding，这里去掉以保持一致
    return 'h5_' + base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b'=').decode('ascii')


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode('utf-8')).hexdigest()


def create_token_preview(token: str) -> str:
    return f'{token[:7]}...{token[-4:]}'


def main() -> None:
    token = create_token()
    print(f'token:        {token}')
    print(f'tokenHash:    {hash_token(token)}')
    print(f'tokenPreview: {create_token_preview(token)}')
    print()
    print('settings.json 中 h5Access 可参考的字段：')
    print(json.dumps({
        'enabled': True,
        'token': token,
        'tokenHash': hash_token(token),
        'tokenPreview': create_token_preview(token),
    }, indent=2))


if __name__ == '__main__':
    main()
