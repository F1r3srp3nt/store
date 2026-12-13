---
id: developer-privacy-declarations
language: en
title: HCG Store Developer Privacy Declaration Requirements
version: 0.1.0
status: draft
phase: before-third-party
category: privacy-gdpr
audience: developer
acceptance: clickwrap
products: [hcg.store]
jurisdictions: [NO, EEA]
summary: What a third-party developer must declare about a product's processing of personal data, using HCG Store's existing privacy declaration format, review and release privacy gate.
---

DRAFT — not in force. For review by the founder and qualified counsel.

## 1. Purpose and status

1.1 These requirements form part of the Developer Distribution Agreement. They apply to every third-party product on HCG Store once third-party distribution is enabled. They use the privacy declaration format, review workflow and release privacy gate that HCG Store already uses for HCG's own products. There is no separate format for developers.

1.2 A declaration tells end users, before they obtain a product, what the product does with personal data. It does not replace your own privacy policy, and it does not make HCG responsible for your processing.

## 2. Roles

2.1 You are the controller for the processing your product carries out. Your declaration names you as the controller (`controller: third-party`, with your name and the address of your own privacy policy).

2.2 HCG is the controller for HCG Store's own processing: browsing the Store, sign-in with HCG Connect, purchases, delivery and HCG's own support. That processing is described in HCG Store's privacy notice, not in your declaration.

2.3 Your product's privacy page on HCG Store shows your name and links to your own policy. It never describes HCG as responsible for your processing.

## 3. Your own privacy policy

You must publish a privacy policy for your product at a stable HTTPS address, in at least English [[FOUNDER: whether a Norwegian version is required for products offered in Norway]]. It must cover the information GDPR Arts. 13 and 14 require, and be consistent with your declaration.

## 4. The declaration format

4.1 Each declaration uses the `hcg.privacy-declaration` format, version 1, and covers one product for a stated range:
- `appliesTo`: platforms with an inclusive version range, channels (for example stable or beta), and the exact HCG Store releases the facts were verified against;
- `declarationVersion`: the version of your disclosure;
- `privacyPolicy`: the policy the declaration belongs to;
- `inventory`: the permissions, network hosts and dependencies, written as raw identifiers exactly as the platform names them;
- `verification`: when and how you last verified the facts.

4.2 **All 19 topics are required.** Each answers one fixed question:
account requirements; personal data; data sources; local processing; server processing; purposes; legal bases; permissions; network connections; third-party recipients; analytics and telemetry; advertising and tracking; AI processing; international transfers; retention; deletion; user controls; automated decisions; children.

4.3 Each topic has a classification:
- `yes`: needs at least one item describing what happens;
- `no`: needs a summary of the basis for that answer, and evidence;
- `not-applicable`: needs a summary of why, and evidence;
- `unverified`: you have not verified the answer.

4.4 **Missing is never "no".** An answer without evidence must be `unverified`. HCG Store shows `unverified` as it is. A declaration that leaves out a topic is invalid.

## 5. Evidence

5.1 Each answer is supported by evidence: a reference to source code at a commit, a binary, configuration, documentation, a release record, vendor terms, a test, or your own statement. Each piece of evidence states whether a person, an automated tool, or an AI-assisted process produced it.

5.2 Declarations appear in HCG Store's public catalogue. Evidence references must therefore never contain internal URLs, credentials, or the names of private repositories. Refer to a release, a public document, or describe the evidence in words.

5.3 Evidence produced only by automated or AI-assisted means is "machine-only". The reviewer must confirm each such topic individually. AI-generated descriptions alone never get a declaration approved.

## 6. What to declare

6.1 Declare all processing of personal data by your product and by any SDK, library or service it includes, including:
- every network host the product contacts, and why;
- every operating-system permission and entitlement it requests, and why;
- analytics, crash reporting and telemetry, including whether they are on by default and how to turn them off;
- advertising, tracking and any sharing for those purposes;
- AI processing: what data is used, where it runs, which provider, and whether data is used for training (see the Developer Content and Security Guidelines);
- international transfers outside the EEA and the safeguard used;
- retention periods, how deletion works, and what users can control;
- automated decisions with legal or similarly significant effects;
- whether the product is directed at or likely used by children.

6.2 Describe what the product actually does, not what you intend. If a feature is optional, say so.

## 7. Review and approval

7.1 You (or a person you have authorised with HCG's publishing grant) create the declaration as a draft and submit it for review.

7.2 A person holding HCG's privacy review permission reviews it. Approval binds to the exact content (its SHA-256 hash) and includes the reviewer's own attestation. The person who submitted a declaration does not approve it. HCG Executable Maker, other tools and automated jobs can never approve a declaration.

7.3 The reviewer may approve, request changes, or reject, with reasons. An approved declaration is superseded when a later one is approved for an overlapping range.

7.4 Approval means a person at HCG reviewed the declaration for completeness and plausibility against the evidence given. It is not an audit of your processing and not a finding that it is lawful.

## 8. Release privacy gate

8.1 A release requested for public delivery can be approved and published only if an approved declaration covers it: the product, every platform of the release, its version and its channel.

8.2 Tools such as HCG Executable Maker may send a privacy manifest (`hcg.privacy-manifest` v1) with a release, listing the permissions, network hosts and dependencies they detected. A list that is absent means "not detected", never "none".

8.3 If a release adds a permission, network host or dependency that your approved declaration does not list, public approval is refused until an updated declaration is approved. Removals do not require review.

8.4 Public releases that are found not to be covered are flagged for remediation. You must submit a covering declaration within [[FOUNDER: remediation period]]; otherwise HCG may disable the release under the Developer Suspension and Appeal Policy.

## 9. Keeping it current

9.1 Update your declaration before you release a version that changes your processing, and whenever you learn that it is inaccurate.

9.2 Tell HCG without undue delay if you discover that a published declaration is materially wrong. HCG may show a notice on the product's privacy page until it is corrected.

## 10. End users' privacy requests

10.1 You handle requests from end users about your product's processing (access, erasure, objection and the other GDPR rights) within the time the law requires.

10.2 If HCG receives a request that concerns your processing, HCG tells the person to contact you, or forwards it to you if the person agrees. [[COUNSEL: whether HCG forwards requests or only redirects them]]

10.3 Under the default arrangement, HCG does not give you buyers' personal data. [[COUNSEL: whether and on what basis buyer data is shared with developers under the chosen seller model]]

## 11. Consequences

A declaration that is false, misleading or materially incomplete is a breach of the Developer Distribution Agreement. HCG may refuse approval, disable releases, or suspend the product, with a statement of reasons and the right to appeal.
