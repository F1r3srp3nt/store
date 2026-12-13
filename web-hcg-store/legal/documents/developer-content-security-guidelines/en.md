---
id: developer-content-security-guidelines
language: en
title: HCG Store Developer Content and Security Guidelines
version: 0.1.0
status: draft
phase: before-third-party
category: security-trust
audience: developer
acceptance: clickwrap
products: [hcg.store]
jurisdictions: [NO, EEA]
summary: The content, security, signing, privacy-labelling and AI-disclosure rules a third-party product must meet before HCG Store approves a release.
---

DRAFT — not in force. For review by the founder and qualified counsel.

## 1. Purpose

1.1 These guidelines form part of the Developer Distribution Agreement. They set the rules a product and each of its releases must meet. HCG's manual release review in Ship to Store checks a release against them. Third-party distribution is disabled until these guidelines are approved and the founder enables it.

1.2 Meeting these guidelines does not make a product lawful or secure, and approval is not a certification. You stay responsible for your product.

## 2. Content rules

2.1 Your product and listing must be lawful in Norway and in the EEA countries where you distribute it, and must not contain, promote or facilitate:
- content that is illegal, including content that infringes intellectual property rights, unlawful hate speech, threats, and material that sexually exploits children;
- fraud, phishing, scams or deceptive financial schemes;
- impersonation of HCG, another developer, a product or a person, or names and icons that are confusingly similar to theirs;
- [[FOUNDER: policy on adult content, gambling, weapons, drugs and other restricted categories]].

2.2 **Honest listings.** Never invent or buy ratings, reviews, download counts, user numbers, awards, endorsements or screenshots. State the development status and release availability truthfully and separately. Do not claim a feature, platform or compatibility you have not built and tested.

2.3 **No hidden purpose.** The product must do what the listing says. Undisclosed functions that the end user would not expect, such as background data collection, advertising, cryptocurrency mining or reselling the device's resources, are not allowed.

## 3. Malware and harmful behaviour

3.1 Products must not contain malware, including viruses, trojans, ransomware, spyware, stalkerware, keyloggers, backdoors, or code that disables security features without the user's informed choice.

3.2 Products must not download or run executable code that changes the reviewed functionality, except updates delivered through HCG Store or through an updater that is disclosed on the listing and in the privacy declaration. [[FOUNDER: whether developer-run updaters are allowed for Store products]]

3.3 Products must not obfuscate code in order to hide behaviour from review. Ordinary minification and licence protection are not hiding.

3.4 Products must not lock, encrypt or delete the end user's own data to enforce a licence, payment or subscription. When a licence ends, the product may stop offering licensed features; data the user created must stay readable and exportable.

## 4. Files, hashes and build provenance

4.1 Every file is uploaded through Ship to Store with its declared name, platform, format, architectures, minimum OS, size and SHA-256. HCG Store recomputes the SHA-256 itself, checks the format and archive safety (for example path traversal, symbolic links, encryption and expansion ratio) and refuses mismatches.

4.2 To submit a release, each file needs its build provenance: the source commit, the build provider (local, CI or an HCG build host) and the toolchain. A manual upload is accepted but labelled "Manual upload: no build evidence", and HCG may refuse public approval for it. [[FOUNDER: whether manual uploads can be approved for public third-party releases]]

4.3 You may attach an HCG Release Passport (`hcg.release-passport` v1) and an HCG Signing Report (`hcg.signing-report` v1) for a file. They must match the file's name, size and hashes exactly. HCG Store records them as *reported* evidence; they never replace HCG Store's own checks.

4.4 Releases are immutable. A changed file needs a new review, and a published release needs a new build number to change.

## 5. Code signing and notarization

5.1 Sign your files with your own certificates. Never send signing keys or certificates to HCG; HCG Store never receives them. The certificate's signer is shown on the release next to the registered owner and the publisher. A signer that differs from the owner is shown as it is.

5.2 Minimum requirements for public approval today:
- **macOS**: every file end users receive must be Developer ID signed and notarized, as verified by HCG Store's own macOS check of those exact bytes. A signing report, passport or tool output is not enough;
- **iOS and iPadOS device builds** must be installable; unsigned builds, builds without a provisioning profile and Simulator builds are refused;
- **Android APKs** must be signed; App Bundles (AAB) are for review only and never delivered to end users;
- **Windows**: [[FOUNDER: whether Authenticode signing is mandatory for public third-party releases]];
- **Linux**: [[FOUNDER: signing requirements for Linux packages]].

5.3 HCG may withdraw a release if its certificate is revoked or the signature or notarization stops being valid.

## 6. Data minimisation

6.1 Collect and process only the personal data your product needs for the features the user uses. Prefer processing on the device.

6.2 Do not require an account, sign-in or network connection for features that do not need one. Do not use hardware fingerprinting to identify users or devices unless it is essential to a disclosed feature and your declaration says so.

6.3 Set retention periods and delete data when they end. Let users delete their data and export what they created.

## 7. Network traffic

7.1 No hidden network traffic. Every network host your product contacts must be listed in your privacy declaration's inventory, with its purpose.

7.2 HCG Executable Maker and other tools may report the permissions, network hosts and dependencies they detect in your files (`hcg.privacy-manifest` v1). When a release adds a permission, host or dependency your approved declaration does not list, public approval is refused until an updated declaration is approved.

7.3 Use encrypted connections (TLS) for every transfer of personal data or credentials.

## 8. Honest privacy labels

Your privacy declaration must be complete, accurate and supported by evidence, as set out in the Developer Privacy Declaration Requirements. An answer you have not verified must be marked "unverified", never "no". A false or misleading declaration is a serious breach.

## 9. AI features

9.1 If your product uses artificial intelligence (for example a language model, image generation, speech recognition, or automated classification), disclose in the declaration's `aiProcessing` topic and on the listing:
- what the feature does and what data it uses;
- whether processing runs on the device or on a server, and which provider runs it;
- whether user data is used to train or improve models, and how the user can opt out;
- whether outputs can be inaccurate, and any human oversight.

9.2 Mark content as AI-generated where users could otherwise mistake it for human-made, and tell users when they are interacting with an AI system. [[COUNSEL: applicability of the EU AI Act transparency duties in Norway and the EEA]]

9.3 AI features must not make decisions with legal or similarly significant effects on users without the safeguards the law requires. Declare any such decisions in the `automatedDecisions` topic.

## 10. Sensitive data

10.1 If your product processes special categories of personal data (such as health, biometric, genetic data, sex life, religious or political views), financial data, precise location, or the content of communications, you must: say so prominently on the listing and in the declaration; have a lawful basis and, for special categories, a condition under GDPR Art. 9; apply stronger security; and not share it for advertising.

10.2 HCG may ask for evidence of your assessment (for example a data protection impact assessment) before approving. [[FOUNDER: when HCG requires a DPIA summary]]

## 11. Children

11.1 Declare in the `children` topic whether your product is directed at children or likely to be used by them.

11.2 Products directed at children must not include behavioural advertising or profiling, must use privacy-protective defaults, and must obtain parental consent where the law requires it. [[COUNSEL: age of digital consent in Norway and the EEA countries served, and age-rating requirements]]

11.3 [[FOUNDER: whether HCG Store accepts products directed at children]]

## 12. Vulnerabilities and incidents

12.1 Publish a way for people to report security problems in your product, and handle reports in good faith.

12.2 Tell HCG without undue delay through [[FOUNDER: developer security reporting channel]] if a vulnerability or compromise affects end users of your product, your signing keys or your HCG accounts.

12.3 HCG may disable or withdraw a release at once to protect end users, under the Developer Suspension and Appeal Policy.

## 13. Changes

HCG may update these guidelines. HCG gives notice as set out in the Developer Distribution Agreement. A release already published is not withdrawn only because the guidelines changed, unless it creates a security or legal risk.
