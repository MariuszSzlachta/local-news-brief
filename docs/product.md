# Local News Brief — Product Brief

## What Local News Brief does

Local News Brief is a personalized news aggregator. Users open the app to a single screen of brief summaries covering the stories that matter to them, with links to the original sources. They can quickly understand what happened, revisit an earlier brief, or open a full article. When they want more detail, they can ask AI a question directly from the brief.

Users describe their interests in their own words. The app remembers the preferences they agree to save, suggests ways to refine them, and adapts recommendations over time based on what they open. It occasionally surfaces a story outside their usual topics to help them discover something new.

This document supplies product context for feature planning and describes intended behavior. The delivery sequence and domain boundaries are proposals. The [architecture guide](architecture.md) defines how the code is organized.

## Features

### Accounts and reading preferences

- Users create an account and sign in with an email address and password. Preferences belong to the account and are available when the user signs back in.
- During onboarding or later, a user can write something like “I’m interested in public transport in Warsaw, local development projects, and major energy news.” AI can ask about the city, the scope of a topic, or the kinds of stories the user wants, then suggest what to save. Users can review, edit, or remove saved interests. A natural-language description is enough to get started.
- Users choose a brief length from **XS, S, M, L, and XL**. The backend owns the size catalog and its rules and stores the selected size identifier. Size controls how much text a brief contains. The exact limits and default size are open decisions.

### Home screen and archive

- The home screen shows a personalized selection of briefs. The design renders guide the layout. Each brief card lets the user identify the event, read the summary, and open the original sources in their browser.
- The selection and order take into account saved interests and how recent the material is. When several publications cover the same event, one brief can combine their reporting and link to each source.
- The archive lets users revisit earlier briefs. The proposed model preserves the published text and its source links. Preference changes then shape future briefs, while the archive preserves what users could read at the time.

### Freshness for selected sources

- When users open the app, they immediately see the latest available content. The app checks whether selected sources are due for a refresh and can request one. New material appears once it has been processed. The view can show when the last successful refresh took place.
- A single source refresh can serve many users. If a source is temporarily unavailable, the app uses the last successfully fetched data. The refresh cadence and the rules for choosing sources to refresh more often are open decisions.

### Recommendations and learning from activity

- A **Suggested** section surfaces material based on saved interests and reading activity. An occasional suggestion outside the user's usual interests makes room for discovery.
- Opening a brief or following a source link can inform recommendations. A click records that a user opened the material. Whether they finished reading remains unknown. Recording the two click types separately lets the recommendation rules give each signal a different meaning.
- Declared interests and signals inferred from activity serve different purposes. Users can change their saved preferences independently of their click history. Recommendations can start from declared interests as soon as onboarding is complete, while the history is still empty.

### Questions about events and premium updates

- Users can ask a question from a brief, such as “What do we know about the opening date?” AI answers in the context of that event using available material, cites its sources, and explains when the material is insufficient to answer.
- The premium option adds an on-demand search for the latest reporting. The answer includes sources and the dates or times of the updates it finds so users can distinguish later reporting from information already in the brief.
- In the proposed flow, the answer is a separate result. The question can give the user more information about the event, while the published brief retains its own version history.

### Home-screen widgets

- Users can add widgets to their home screen, such as weather for a selected location or a market quote for a financial instrument they follow. Each widget gets data from a provider suited to its purpose and shows the data timestamp where it matters.
- Each widget has its own configuration, refresh cycle, and unavailable state. The home screen displays widgets alongside briefs and can still show the rest of the content when one provider is unavailable.

### Payments and usage-based billing

- The intended model is **pay as you go**, with charges based on measurable usage. AI tokens and traffic are candidate billing units. The definition of billable traffic, how usage translates into charges, and any fixed base fee are open decisions.
- Usage tracking should record the type of operation that incurred a cost and associate that cost with an account where applicable. Records should identify the underlying operation across retries so it can be billed once. Shared source aggregation and on-demand premium requests incur different kinds of costs.
- Entitlement to search for premium updates and the charge for doing so are separate product rules. The app checks entitlement before starting paid work. Pricing rules determine the charge from recorded usage and the outcome of the operation. Access tiers and billing for interrupted operations are open decisions.

## Domain terms

| Term | Meaning |
| --- | --- |
| Source | A news publisher or provider. A source feed, such as RSS, defines how the app retrieves its publications. |
| Source item | A single publication from a source, with a link and any available metadata. |
| Event | A topic or occurrence covered by one or more source items. It can appear in later briefs as the story develops. |
| Brief | An in-app summary of an event with links to source items. It can have a published version and a length variant. |
| Home screen | A personalized selection of briefs, recommendations, and widgets. |
| Brief archive | A view for revisiting earlier content. |
| Preference | An explicitly saved interest or presentation choice, such as brief length. |
| Activity signal | A recorded action, such as opening a source link, that can inform recommendations. |

## Proposed bounded contexts

Each row identifies a proposed owner for a set of business rules. The modules can initially run in one deployment. A user-facing view can bring together data from several contexts.

| Context | Owns | Exposes |
| --- | --- | --- |
| Accounts and Access | Account identity, registration, sign-in, and sessions. | Account identifiers and authenticated identity. |
| Reading Preferences | Explicit interests, profile edits, and the brief size catalog. A conversation with AI can propose a profile change. | Saved preferences and rules for the selected size. |
| Content Aggregation | Source catalog, fetching, normalization, publication deduplication, and source freshness. | Normalized source items with provenance and source freshness status. |
| Briefs and Events | Grouping source items by event, creating and publishing briefs, and tracking versions. This is a proposed shared boundary for the initial release. | Published and historical briefs, event identifiers, and associated source items. |
| Recommendations | Activity signals, ranking, and how often to surface suggestions outside the user's interests. | Ranked suggestions and, where needed, a reason for a suggestion. |
| Event Questions | Handling questions, selecting source material, optionally searching for updates, and answering with citations. | Answers with the sources used, plus usage data for the operation. |
| Widgets | Available widget types, user configuration, provider data, and freshness. | Prepared widget data with timestamps. |
| Billing and Entitlements | Usage records, pricing rules, and access to paid features. | Access decisions for paid operations and charges associated with an account. |

The home screen reads published briefs, applies preferences, and can include recommendations and widgets. The archive reads publication history. Event questions use an event identifier and associated sources. Billing receives usage records from completed operations. Keep each product rule with the context that owns it. Several features can use the same AI model through adapters, with separate rules for interpreting preferences, generating briefs, and answering questions.

## Scaling without heavy infrastructure at launch

- Separate home-screen reads from source fetching, brief generation, and widget refreshes. Opening the app can trigger a freshness check while the screen renders from prepared data.
- Fetch source material once and reuse it across users. Use stable source, item, and job identifiers for retries. Repeating a fetch should update available data without duplicating source items.
- Reuse a prepared brief variant when the event, source material version, size, and other content-affecting inputs match. Individual preferences can primarily determine selection and ranking.
- As traffic grows, scale fetching, generation, and reads independently. Track source lag, time from ingestion to publication, screen response time, and the cost of each kind of AI operation. Queueing, caching, and deployment choices belong in the plan for the relevant feature.

## Proposed delivery sequence

1. **First reading release.** Accounts, explicit preferences and brief sizes, an initial set of sources, home-screen briefs, source links, an archive, and basic refresh behavior. Users can set up their account, read a brief, and return to it later.
2. **Personalized discovery.** Conversational interest setup, profile edits, click tracking, and the Suggested section. New accounts can receive suggestions based on declared interests from the start.
3. **Event questions and paid usage.** Answers grounded in brief sources, premium searches for updates, usage measurement, entitlements, and charging under the agreed pricing rules. Usage tracking needed to inform pricing can begin earlier.
4. **Widgets and broader coverage.** Initial widgets, additional sources, and adjustments to refresh cadence based on observed load and user needs.

## Open decisions for feature plans

- Initial sources and the starting geographic and topical scope.
- Rules for XS–XL, the default size, and whether the same preference might eventually apply to AI answers.
- How long a brief stays current, which briefs appear in the archive, and how long they remain available there.
- Which sources to refresh when users open the app and what delay is acceptable.
- When AI saves a suggested interest, how users confirm changes, and what control they have over personalization based on clicks.
- Access to standard questions about briefs, the scope of premium search, usage measurement, prices, and any base fee.
- The first widget and how current its data needs to be.
