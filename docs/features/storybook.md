# The admin interface's stories and tests

Every component and page of the admin interface has a stories file beside it:
each state it can be in, drawn from made-up answers and used the way a person
would use it. The same stories are its documentation, its component tests and
its accessibility tests.

The guide for writing one is the first page of the Storybook itself, and its
source is [`resources/js/Guide.mdx`](../../resources/js/Guide.mdx).

## Running it

```sh
npm ci
npm run storybook          # http://localhost:6006
npm run coverage           # unit tests and stories, with coverage
npm run test               # the unit tests alone
npm run test:stories       # the stories alone
npm run build-storybook    # writes storybook-static, which is not committed
```

The stories run in the Google Chrome installed on the computer. Nothing needs
to be downloaded: set `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` when installing.

## What fails

| What | Where it is decided |
|---|---|
| a check in a story, or an error | the story |
| an accessibility finding | `.storybook/kit/checks.js` |
| a warning from Vue | `.storybook/kit/checks.js` |
| a request nothing answers | `.storybook/kit/mockApi.js` |
| scrolling sideways at 320 pixels | `.storybook/kit/checks.js` |
| a component with no stories file | `resources/js/stories.test.js` |
| under 100 % of lines, branches, functions or statements | `vitest.config.js` |

The interface is dark only, so there is no light theme to check.

## The gate

`.githooks/pre-commit` runs `npm run coverage` and `npm run build`, and builds
the Storybook when its setup or a library changed. `npm ci` turns the hook on.
Only a commit of nothing but Markdown or `docs/` skips it. The stories do not
run in CI, so do not use `--no-verify`.

The hook refuses files that are changed but not staged, because the tests read
the files on disk rather than the commit.

The Rust checks are separate, and run in CI as before.

## How it is put together

| Path | What it is |
|---|---|
| `.storybook/kit/` | shared helpers, copied in whole. Do not edit them here |
| `.storybook/preview.js` | what every story starts with: the router, a session, the made-up server |
| `resources/js/test/fixtures/api.js` | the server's answers, in the shapes of `src/app/http/controllers` |
| `resources/js/test/fixtures/schema.json` | the answer of `GET /api/policy/schema` |
| `vitest.config.js` | the tests |

## Worth knowing

- **The tests are not in `vite.config.js`.** The container image builds the
  interface from that file, `package.json` and `resources/` alone. An import
  from `.storybook` or `vitest` there would break the image. `.dockerignore`
  keeps the stories and tests out of it.
- **Change an answer when the server's changes.** Nothing compares the fixtures
  with the Rust handlers.
- **This repository is public.** Addresses, names and serial numbers in a story
  are made up: `02:00:00:…`, `192.0.2.…`, `example.com`.
- **Dialogs are native.** They sit above the page, so a story finds what is in
  one with `screen`, not with `canvas`.
