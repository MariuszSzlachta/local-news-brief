# Product roadmap

The first target is a reader who wants a short local update and can check
each claim against its source. These milestones describe direction. They
carry no release dates.

## Available in the development preview

- Compare XS, S, M, L and XL versions of one sample story.
- Exercise email confirmation, sign-in, recovery and sign-out in a configured
  test environment. [Accounts acceptance](accounts-release.md) is still open.

## Before beta

Complete [Accounts acceptance](accounts-release.md) on the beta candidate.
Keep registration closed to the public until that review passes.

## Next milestones

1. **Bring in real reporting.** Read selected RSS feeds, identify duplicate
   items and retain the publisher, original URL and publication time.
2. **Generate a briefing with the Vercel AI SDK.** Use the reader's chosen
   length to summarize the selected reporting. Keep source links with each
   item. If generation fails, preserve access to the original stories.
3. **Answer questions about a story.** Use the same reporting as context.
   Cite supporting articles and tell the reader when the sources cannot
   answer a question.
4. **Personalize subsequent editions.** Save explicit preferences, let the
   reader revise them and provide access to previous briefings.

The Vercel AI SDK integration is planned. The current preview uses authored
examples. See the [product brief](product.md) for longer-term ideas and open
decisions.
