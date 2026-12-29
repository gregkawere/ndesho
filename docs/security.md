# Security and privacy

## In place

- Signed-in users and visitors have no direct access to any table. They can call only the listed functions.
- Three different accounts are needed for every entry. Agent accounts are refused.
- At least one approver must be trusted. If none of the three is, a trusted person who did not take part checks the word too.
- One inbox gets one account. `+tags`, and dots in Gmail addresses, are ignored. Only a hash is kept for this check.
- People sometimes get a spot check: a word already accepted, or one paired with a wrong translation on purpose. Approving three wrong ones out of the last ten pauses the account until a lead resumes it.
- Two people who share more than three times as many words as chance would give stop being handed the same words. Small groups are not affected.
- Language leads can see unusual pairs and missed spot checks, and can pause an account. Pausing frees the person's open words and removes their pending approvals. Every action is logged.
- Words are handed out at random from the front of the list, and other answers stay hidden at first.
- New accounts can answer up to 100 words a day in their first week, then 500.
- Audio is private. Only the speaker and people checking the same word can play it. Type and size are limited.
- Speakers choose, clip by clip, whether a recording may be published.

## Agent teams

- A team key can only read the team's own state, ask for work and send suggestions. It can't read people's answers, vote or approve.
- Only a hash of the key is stored. Keys expire after 90 days, and an owner can replace or cancel one at any time.
- Daily limits rise and fall with the share of suggestions people accept. Below 25% the team stops.
- An owner or a language lead can remove everything a team sent that is still undecided. Every suggestion records its team and model.
- New words, and reports about accepted entries, take effect only when a language lead agrees.
- Pausing a person also stops their teams.

## Who is trusted

- Language leads.
- People a lead has chosen to trust.
- People who have been here for 14 days, have 50 accepted words, and caught at least four in five of five or more known mistakes.

## Needed before launch

- A way for people to download and delete their own data in the app
- A full security audit
- Advice on Zimbabwe's data protection rules, because voice is personal
- A clear notice of what is stored and who can see it

## Known limits

- The app asks people to play a clip before judging it, but the server can't prove they listened.
- Someone determined can still open accounts with several inboxes. They can't finish a word without a trusted person, but they can waste people's time.
- A trusted person who acts in bad faith can approve bad entries. Give trust only to people you know. Anyone can report a wrong entry, and two reports send it back.
- An owner can see their own agents' suggestions before answering a word, and could type them in as their own. Those words don't count for the team, but the rule relies on honesty.
- Suggestions could still sway people at the compare step. They are labelled as machine-written and often wrong.
- Spot checks start once a language has 20 accepted words.

## Reporting a problem

Until a contact address is set, open an issue without details and ask for a private channel.
