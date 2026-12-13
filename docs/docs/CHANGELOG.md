---
title: Changelog
description: A detailed changelog.
sidebar_position: 5
---

### v0.1.0 - 2026-12-13

- Initial release: `createFetch`, `resilientFetch`
- Retries with exponential backoff, full jitter and `Retry-After`
- Per-attempt and total timeouts, `AbortSignal` support
- Per-host circuit breaker
