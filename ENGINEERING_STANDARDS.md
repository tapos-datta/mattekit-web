# Human Engineering Standards

Write code as an experienced software engineer would design, implement, review and maintain it.

## 1. Code quality

- Prefer simple, readable and maintainable solutions.
- Avoid unnecessary abstractions, wrappers, factories and utility functions.
- Do not introduce design patterns without a clear engineering reason.
- Use meaningful names that communicate intent.
- Keep functions focused and reasonably small.
- Avoid deeply nested conditions and unnecessary complexity.

## 2. Architecture

- Establish clear boundaries between packages.
- Keep `packages/mattekit` independent of the web application.
- Avoid circular dependencies.
- Design public APIs intentionally rather than exposing internal implementation details.
- Do not prematurely optimize or build features that are not required.

## 3. TypeScript

- Enable strict TypeScript.
- Avoid `any` unless there is a documented reason.
- Prefer explicit types for public APIs.
- Use inference where it improves readability.
- Avoid excessive interfaces and type aliases that add no value.

## 4. Dependencies

- Prefer native browser APIs where appropriate.
- Add dependencies only when they solve a real problem.
- Avoid installing libraries for trivial functionality.
- Explain significant dependency choices.

## 5. Testing

- Write tests for meaningful behavior, not merely to increase coverage.
- Test edge cases and failure conditions.
- Avoid tests that duplicate implementation details.
- Keep test names descriptive and focused.

## 6. Documentation

- Document public APIs and non-obvious decisions.
- Avoid redundant comments that simply repeat the code.
- Explain why a decision was made when the reasoning is not obvious.

## 7. Implementation workflow

- Inspect existing code before modifying files.
- Follow established project conventions.
- Implement one logical step at a time.
- Run relevant tests after changes.
- Fix errors rather than suppressing them.
- Do not claim that a build or test passed unless it was actually executed successfully.

## 8. Avoid common AI-generated coding patterns

- Do not generate unnecessary boilerplate.
- Do not create placeholder implementations that pretend to be functional.
- Do not add speculative features.
- Do not repeat the same logic across multiple files.
- Do not over-comment obvious code.
- Do not create generic abstractions for one-time operations.
- Do not silently swallow errors.
- Do not use excessive defensive programming without a concrete risk.

## Engineering principle

Every abstraction, dependency, comment and configuration should have a clear purpose.

The goal is production-quality software that another experienced developer can understand, review and extend comfortably.
