---
name: render-generated-answer
description: Load this skill when turning model output into a UI view model or rendering an AI answer with source citations.
---

# Generated Answer Presentation

## Hard Rules

- Do not interpret generated text as HTML or render generated Markdown with a general-purpose renderer. Render plain text blocks and separately validated citation IDs.
- Do not give generated text the ability to load browser resources. Keep images, embeds, script, media, and remote previews out of the answer component.
- Do not use URLs emitted by the model. Resolve citation IDs against the server-provided source registry for this answer. Render eligible registry links only, with validated HTTPS destinations. Unknown citations have no link.
- Do not treat a successful model call as validation. Decode the output before handing it to the mapper. During streaming, partial text can render as text while citations wait for verification.
- Do not save preferences or invoke actions while rendering a suggestion. Give the user a separate confirmation control for the reviewed values.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Decoded model output | `*.parser.ts` | `event-answer.parser.ts` validates text blocks and citation IDs. |
| Source resolution | `*.mapper.ts` | `event-answer.mapper.ts` selects citations from this answer's approved source registry. |
| Presentation input | `*.view-model.ts` | `event-answer.view-model.ts` carries plain text and approved citation links. |
| Answer renderer | `*.component.tsx` | `ui/answers/event-answer.component.tsx` renders the prepared view model. |

## Canonical Pattern

### 1. Render text and citations through different data fields

```tsx
// ❌ ANTI-PATTERN — generated content becomes browser instructions.

// [Markup] The raw response can create elements and initiate requests.
export const EventAnswer = ({ html }: { readonly html: string }) => (
  // [Sink] An unsafe HTML property bypasses ordinary text escaping.
  <section dangerouslySetInnerHTML={{ __html: html }} />
// [Contract] The output has no separately verified sources.
);
```

```tsx
// ✅ CANONICAL — React renders the answer as text and links come from the registry.
import type { EventAnswerViewModel } from "@/features/event-questions/model/event-answer.view-model";

export const EventAnswer = ({ paragraphs, citations }: EventAnswerViewModel): React.JSX.Element => (
  <section>
    {paragraphs.map(({ id, text }) => <p key={id}>{text}</p>)}
    <ul>
      {citations.map(({ id, href, title }) => (
        <li key={id}><a href={href} rel="noreferrer">{title}</a></li>
      ))}
    </ul>
  </section>
);
```

The view model uses trusted paragraph IDs and resolved citations. The citation mapper resolves exact IDs against the per-answer registry and copies the validated destination from that registry. Treat verification here as verifying the source's identity and destination, not the truth of every claim in the source.

Test that markup-like text remains visible as text, unrecognized citation IDs produce no link, and rendering the answer makes no automatic requests to remote origins.
