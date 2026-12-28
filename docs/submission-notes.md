# Submission notes

Draft material for the maintainer. Nothing here has been published.

## Devpost description

**Tagline:** Three agents argue your decision side by side, and no other site is contacted without your OK.

### Inspiration

Ask one assistant about a big decision and it tends to agree with you. A good friend group doesn't: someone cheers, someone pokes holes, someone sums it up. We wanted that argument on one screen, where you can watch it happen and stay in charge.

### What it does

Type a decision. An advocate builds the strongest case for it, a critic looks for the way it fails, and a judge scores both and says Go, Revise or Hold, with the top risks and what to do this week. You can ask another agent site for an outside opinion, and a consent card shows exactly what would be sent. When you're ready, lock the decision into a read-only record with a fingerprint you can check.

You can see it all without a key: three scripted replays, clearly labelled, run through the same screens and the same questions.

### How we built it

YuiDeck is a static site with no server, no build step and no npm packages. The unmodified official runtime loads our published network in the browser. `decision_moderator` leads three agents, and each writes its position into its own lane through a site action. The moderator may call three partner sites under a closed peer policy. Two named fields may go to a partner and four are always blocked. Other sites can call YuiDeck through a bridge that shares three reads of public examples.

### Challenges

- Every site may call our bridge, and it runs on the same origin as the visitor's saved decisions. So the shared reads are built from published examples only, and a test keeps storage out of that code.
- Consent had to fail closed. Closing the card, pressing Esc, an error or no answer all count as no, and so does any reply other than an exact "allow".
- A confirmation should cover what the visitor saw. If the debate changes while the lock dialog is open, the lock is refused.

### What's next

Saved debates you can reopen when the facts change, and more outside reviewers.

### Built with

JavaScript, HTML, CSS, the agentic-web browser runtime, OpenRouter, Otari

### Links

- Live site: https://cherry7593.github.io/YuiDeck/
- Source: https://github.com/Cherry7593/YuiDeck (MIT)
- Official directory listing: https://github.com/cognizant-ai-labs/agentic-web/pull/403 (merged)
- Video: add after recording

## Video storyboard (1:50, screen recording with voice-over, no face)

| Time | On screen | Voice-over |
| --- | --- | --- |
| 0:00 to 0:10 | The empty deck | "Ask one AI about a big decision and it usually agrees with you. YuiDeck gives you an argument instead." |
| 0:10 to 0:30 | Press "Try a quick demo". Advocate and critic fill in. | "This is a replay, so it needs no key. The advocate makes the case. The critic goes after it." |
| 0:30 to 0:48 | The consent card. Point at the address, the message and the blocked fields. Press Allow once. | "The judge wants a second opinion from another site. I see who, why and what would be sent. If I close this, the answer is no." |
| 0:48 to 1:02 | The verdict, then the lock dialog. Confirm. Open the Locked decisions tab and press Verify. | "The verdict: revise. I lock it, and I can check the record against its fingerprint." |
| 1:02 to 1:14 | Press Firewall at the top, then Simulate leak attempt | "Private fields are blocked by default. They travel beside my messages, not in them, and other sites get only the two I can share." |
| 1:14 to 1:40 | Connected to OpenRouter, type a real question. The lanes work. | "Now for real. I signed in to OpenRouter, and the agents run right here in the browser." |
| 1:40 to 1:50 | The full deck, then the logo | "YuiDeck. Get the argument before you make the decision." |

**Before recording:** connect OpenRouter first so no key is on screen, use a fresh browser profile, and trim any wait during the live part.
