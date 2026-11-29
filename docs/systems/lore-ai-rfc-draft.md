# RFC draft: AI help for IxWiki lore, with no AI-written lore

*Draft for posting as IxWiki:Requests for comment. Written for the IxWiki community. It asks whether to build anything at all before a line of it is built.*

## Summary

We would like to use AI to help people write better, more connected lore without letting it write any. The AI would read the wiki, remember it, connect pages, ask questions and check hard facts. Every word of lore stays written by a person.

Nothing in the AI part is built yet, and nothing will be until this discussion closes. Some groundwork that needs no AI is being built now: a way to see how every page connects to a nation's main page, and a machine-readable record of which pages are canon. Both are described below, because the AI features would read them.

## Why

IxWiki's Lore Theory says good lore answers one question: "why do I need to know this to understand this world?" Every page sits in a chain: world, nation, culture, tradition, object. Main pages are hubs, load-bearing pages are spokes, and the rest is the wheel. A page with no foundation is a mountaintop with no mountain.

A recent check of the wiki found that the shape drifts as the wiki grows:

- 4,771 content pages.
- 1,100 pages that no other page links to.
- 64 of 207 country main pages have fewer than 5 pages linking to them, and 30 have none.
- 771 pages carry a WIP banner saying they "may not be canonical". Nothing records canon status in a way anyone can look up. "Canonical Article" is tagged for deletion, and Common Core is itself marked WIP.

Nobody can read 4,771 pages. A tool that can is useful, as long as it only helps people and never replaces them.

## What is proposed

1. **The AI never writes lore.** Not a sentence, an edit summary or a template. When someone asks it about the world, the answer is word-for-word quotes from the wiki with links, never a summary the AI composed.
2. **Public flags for hard-fact contradictions.** When two pages disagree about a hard fact, the AI shows a note in the margin of both pages. Hard facts are dates, offices held, borders, deaths and the parties to a treaty. Interpretation is never flagged: how a nation feels about a war is lore, not an error. Only the checker raises flags. People cannot, so a flag cannot be used by one nation against another. Flags appear on any page at any tier, and anyone can read them.
3. **Echoes of recurring ideas.** When something you are writing already appears elsewhere, the margin shows where, with the existing text quoted. You choose whether to connect, borrow, differ or ignore it.
4. **Opt-in questions.** If you turn it on, the AI asks questions while you write, such as "who maintains this road?" or "what did the neighbouring nation call this before the war?". It asks and never answers, and it stays silent unless you ask for it.
5. **Why-chains.** Under a page's title, the path from a nation's main page to the page: Urcea, Culture of Urcea, Saffron Festival. If there is no path, the page says it is not yet connected to a nation's main page and names the nations it seems to belong to, so the writer knows what to link from. This part needs no AI and is being built now.
6. **A collision finder.** When two writers are heading towards the same ground, such as two pages inventing the same festival or two nations claiming the same founder, it tells both of them so they can talk first.
7. **A Read-Idea librarian with an import-residue check.** Give it an idea and it finds the pages and passages already on the wiki that touch it, quoted and linked. It also checks work brought in from outside the wiki for leftovers that do not belong in this world, such as real-world names or phrases carried over by accident.

Items 2, 3, 4, 6 and 7 would each get their own design, and their own chance for comment, before they are built. This RFC asks about the principles, not the details.

## What it will never do

- Write, rewrite, continue or suggest wording for any page, section, edit summary or template.
- Decide what is canon, or change a page's canon status.
- Flag interpretation, tone, quality or taste. It checks only dates, offices, borders, deaths and treaty parties.
- Let anyone raise a flag against a person or a nation.
- Score, rank or grade writers or nations.
- Send you messages or add dashboards. Results show only where you already look: while editing, in the margin, and under a page's title when reading.
- Answer questions about the world in its own words.

## How canon tiers work

Canon is tiered, from highest to lowest: Common Core, Canon, Draft, Future and Non-canon.

- **Existing banners keep working.** The tier comes from what pages already use. A page with {{WIP}} or a nation's WIP variant is Draft. {{FutureLore}} makes a page Future, and {{NonCanon}} or {{AbandonLore}} makes it Non-canon. A page with none of these is Canon. If a page has several, the lowest tier wins. Nobody has to retag anything, and no banner changes what it says on the first day.
- **The owner sets it.** A page's nations are the ones named in its categories, plus the nation whose main page it is. The owner of the page's only nation can change its tier. On a page shared by several nations, a change waits until an owner of each of the other nations accepts it, or a steward rules. If anyone rejects it, it goes to the stewards. No nation can change shared lore alone.
- **Anyone else's change waits.** If someone who is not an owner changes a tier, the old tier stays in force until an owner of each of the page's nations accepts it, or a steward rules. A page with no nation has no owner, so the stewards alone rule on it. Owners and stewards see waiting changes in the wiki's editing tools. Nothing about the banner on the page itself changes until then.
- **Common Core needs a steward.** Declaring a page Common Core does nothing until a steward ratifies it. Once ratified, it stays Common Core even if it still carries a WIP banner, which then means "still being expanded", not "not binding". The 58 pages in Common Core today start as waiting for that ratification.
- **Every change is recorded**, with who made it and who accepted it.

Tiers matter to the AI features in one way only: they say how much weight an existing page carries when the AI shows you what is already written.

## Where your lore goes

Reading the wiki for these features means sending page text to a hosted AI provider. The proposal is to use only providers that do not keep what they are sent and do not train on it. The text is sent only to run a feature, and nothing is shared beyond what the feature needs. If no such provider is available, the features wait.

## Examples

**An echo.** A writer drafts a page about a religious conflict and mentions a "Saint's War". The margin shows that the phrase already appears on 45 pages, lists them with the sentence from each, and stops there. The writer might link to the existing war, call theirs something different, or notice that other authors are already describing the same event and talk to them.

**A why-chain.** Under a page called "Saffron Festival", a line reads: Urcea, Culture of Urcea, Saffron Festival. Each step is a link. A reader sees why the festival matters to the nation, and a writer sees which pages hold it up. (The page names here are only to show the format.) A page nothing connects to reads "Not yet connected to a nation's main page", with the nations it appears to belong to.

**A hard-fact contradiction.** The margin of two pages shows the two quotes next to each other and nothing else:

> The Treaty of Harrow was signed in 1923. *(this page)*
>
> ...the war ended with the Treaty of Harrow in 1921. *(another page, linked)*

It does not say which is right or suggest a fix. The authors decide. (This example is invented to show the format. It is not a finding.)

## Questions for the community

1. **Should these be built at all?** Is there a version of this you would want, a version you would not, or no version?
2. **How should Lorewards treat AI-assisted pages?** The features never write text, but a page may have been shaped by an echo, a question or a flag. Should that change anything in Lorewards scoring, or nothing?
3. **Who should the stewards be?** They ratify Common Core and rule on tier conflicts between nations. How should they be chosen, and should they serve fixed terms?
4. **Should drafts be checked?** Should hard-fact checks run on Draft, Future and Non-canon pages, or only on Canon and Common Core?
5. **What's missing?** What should be on the list of things the AI never does, and what help would you want that is not listed?

## What happens next

Comments stay open for the usual RFC period. After it closes, the result decides which of the seven items, if any, get a design. Each design is posted for comment before anything is built. The groundwork described above (why-chains, tiers and the queue for tier changes) needs no AI and goes ahead either way.
