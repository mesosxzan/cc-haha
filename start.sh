#/bin/bash
export SERVER_HOST=0.0.0.0
nohup  bun run src/server/index.ts &
