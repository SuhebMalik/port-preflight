# Contributing

A useful bug report shows the smallest configuration where the expected result differs from the actual result.

1. Run `node --version` and include the version and operating system.
2. Create a tiny service map with invented service names and ports. Include the relevant example variables only. Keep real environment files, hostnames, credentials and personal data private.
3. Include the command, expected outcome, actual problem code and exit status.
4. For a code change, add a failing case in `test/check.test.mjs`, implement the fix and run `node --test`. Keep both text and JSON output usable.
5. Check that the original examples still work. The hiring example passes and the chat example intentionally reports two wrong ports.

Keep default validation offline and deterministic. Runtime tests must use temporary local servers. New diagnostics must avoid printing raw URLs and environment values beyond port numbers. Explain any proposed changes to existing exit codes or JSON fields in the pull request.
