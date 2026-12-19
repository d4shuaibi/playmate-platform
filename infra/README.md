# Infrastructure

## Local (Docker Compose)

Prerequisite:

- Install Docker Desktop for Windows and ensure `docker` is available in PATH.

Start:

```bash
docker compose up --build
```

URLs:

- Admin: http://localhost/
- API health: http://localhost/api/health
- MySQL 8.4 监听 127.0.0.1:3306，用户名和库名均为 playmate，密码见本地配置。
- Redis: localhost:6379
