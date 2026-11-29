# Development image: node runtime only, source is mounted at /workspace.
FROM node:22-slim

WORKDIR /workspace
EXPOSE 3000

CMD ["sh", "-ec", "npm install --no-audit --no-fund && exec npm run dev -- --host 0.0.0.0 --port 3000"]
