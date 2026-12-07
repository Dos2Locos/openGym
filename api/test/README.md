# api tests

```bash
cd api && npm test
```

Most tests need nothing. The ones that store data need a PostgreSQL 17 they can create
databases in. Each test file makes its own `og_t_<random>` database and drops it when done.
Point them at a server with `TEST_DATABASE_URL`:

```bash
docker run -d --name opengym-pg-test -e POSTGRES_PASSWORD=test \
  -p 127.0.0.1:55432:5432 postgres:17-alpine

TEST_DATABASE_URL=postgres://postgres:test@127.0.0.1:55432/postgres npm test
```

Without `TEST_DATABASE_URL`, those tests are skipped and a warning says so. In CI (`CI=true`) a
missing `TEST_DATABASE_URL` is an error instead, so a run that skipped half the suite cannot show
up green.

To clear out databases left behind by a run you interrupted:

```bash
docker exec opengym-pg-test psql -U postgres -Atc \
  "SELECT 'DROP DATABASE ' || datname || ' WITH (FORCE);' FROM pg_database WHERE datname LIKE 'og_t_%'" \
  | docker exec -i opengym-pg-test psql -U postgres
```
