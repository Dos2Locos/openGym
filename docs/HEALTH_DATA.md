# Health data in openGym

openGym is a training tracker. Some of what people record in it, such as an injury or a limitation,
is **health data**, a special category under the GDPR (art. 9). This page says what openGym treats
as health data, who can see it and under which agreement, and what whoever runs an instance has to
do about it. It is a description of the software, **not legal advice**: every instance has its own
controller, and the controller answers for its own compliance.

## Who is the controller

- **Your own instance, for yourself or your family:** you are the controller of your own data
  (the household exemption usually applies).
- **An instance you run for other people** (a gym, a coaching business, friends): **you, the person
  or organisation that runs it, are the controller**. openGym the project hosts nothing, receives
  nothing and has no access to your database. There is no telemetry.
- A professional (coach, physiotherapist) who reads an athlete's data through openGym is a
  recipient on the athlete's explicit agreement. Whether they are a separate controller depends on
  their own relationship with the athlete; that is theirs to settle.

## Intended purpose

openGym **records and follows training, and runs what a professional prescribes**. It does not
diagnose, does not prescribe treatment and does not write rehabilitation programmes. The AI Coach
is told the same (it refuses and points to a health professional). This matters beyond wording:
under the European guidance on medical device software (MDCG 2019-11) the intended purpose decides
whether software is a medical device, and a therapeutic purpose for individual patients brings it
closer to being one. If you build on openGym something that diagnoses or treats, that review is
yours to do first.

## What counts as health data

The catalogue is one file, `api/coach/core/health-fields.js`, read by every route that sends data
out. Today it holds:

| Field | What it is |
|---|---|
| `coach.profile.limitations` | The limitations and injuries a person tells the Coach about |
| `dayNotes.*.tag` = `injured` | A day marked as lost to an injury |

A test walks the known shape of the app state and fails if a field whose name suggests health
(pain, range of motion, rehabilitation, injury) is not in the catalogue. **Free text is not
classified**: session notes, messages and the notes in a profile can contain health data and are
sent under the general consent. The consent screens say so. A word filter would give a false sense
of protection.

**Body weight and measurements are not treated as special-category health data** here. They stay
under the general consent of the Coach and the `training` scope of a professional. That is a
decision worth reviewing if your instance serves people in a clinical or weight-management setting.

## The two agreements

Health data only leaves its owner's profile under an agreement of its own, separate from the rest:

1. **With the AI Coach.** Without it the Coach still works, but gets none of the catalogue. The
   agreement names the provider and where it handles the data (see below), is versioned, can be
   withdrawn from the Coach menu at any time, and takes effect on the next request, because the
   payload is built on every request. An older client that does not know about it never sends health
   data: the failure is towards not sending.
2. **With a professional.** Granting the `health` scope on a link needs the athlete to read and
   accept the notice in the same gesture. It is stored in an append-only log
   (`health_consents`). Stopping it is one gesture and takes effect on the professional's very next
   request. A new version of the notice (`HEALTH_NOTICE_VERSION`) stops counting earlier agreements
   until the athlete accepts it again. The professional can never read `health` without a standing
   agreement, even if the scope is on the link.

The Coach cohort comparison never reads health data.

## The athlete sees what has been read

Settings, under Professionals, has **Who has seen my data**: every read by a professional with its
time and what was read, newest first, and a download of that record together with the health
agreements. The athlete only ever sees their own; no route takes an athlete identifier. The
instance operator has no per-athlete view of it, only aggregate counts.

- **Retention:** the entries last as long as the athlete's account. Set `PRO_ACCESS_RETENTION_DAYS`
  to prune older ones hourly. It is independent of `AUDIT_*`.
- **Erasure:** deleting an account deletes its access entries and its health agreements in the same
  step. Deleting a professional keeps entries for athletes who still exist, because they carry the
  name the professional had then.

## Age: a declaration, not a verification

Spanish law (LOPDGDD art. 7) lets someone consent by themselves from 14; other member states set
other ages. openGym cannot verify an age without asking for documents, which would be worse for
privacy, so it records a **declaration**:

- **Sign-up** (passkey and password) needs the box "I am at least 14 years old". The server refuses
  a registration without it and stores `age14` with the date on the account record. A date of birth
  is never asked or kept. Accounts that already existed are not blocked and are asked nothing.
- **Health** needs, once, a declaration of being of legal age (`adult`, with its date), when the
  person first allows health data for a professional or for the Coach. It is conservative on
  purpose: health is a special category and rules on minors' capacity vary.
- Guest mode asks nothing: there is no account and the data stays on the device.

**The limit:** a declaration does not stop a minor from ticking the box. That is reasonable for
self-hosted software, but it means that **if your instance is likely to have minors, you decide
whether to add your own controls** (parental consent, an invite-only instance with `INVITE_ONLY`,
checking at the door).

## The AI Coach and transfers

When the Coach is on, the consent screen names the provider and shows the **region** declared by
the instance admin in the console (AI Coach, Region): inside the European Economic Area, or
undeclared, in which case the notice warns the data may be handled outside it. openGym cannot find
out where a provider handles data; it is the admin's declaration.

If the provider is outside the EEA, **you** need the contract with it and the transfer safeguards
that apply (standard contractual clauses where needed; the EU-US Data Privacy Framework has been
under judicial review). See [AI Coach](AI_COACH.md#what-actually-leaves-your-server) for the exact
payload. The Coach identifies itself as an AI in the chat, as the EU AI Act (art. 50) requires from
2 August 2026.

## Rights

| Right | How it is met |
|---|---|
| Access | The athlete sees their data in the app and the record of who read it; the export in Settings |
| Portability | Export from Settings; the access record downloads as JSON |
| Erasure | Delete the profile; the access entries and agreements go with it |
| Withdrawal | One gesture, for each agreement, effective on the next request |
| Rectification | The person edits their own data |

## Security measures

Passkeys, signed session cookies, scrypt passwords, origin checks, throttling and an optional
activity log are described in [SECURITY.md](../SECURITY.md). For health data in particular:

- **Encryption at rest is yours to provide.** The database is PostgreSQL with no application-level
  encryption. Put `./postgres` and your backups on an encrypted volume, and encrypt the backups.
- **Backups hold health data.** Treat a database dump like the data itself ([backups](SELF_HOSTING.md#6-backups)).
- Use HTTPS (passkeys require it anyway) and keep the instance updated.
- Limit who has an admin account (`ADMIN_UIDS`); admins can see counts, not an athlete's access record.

## Data protection impact assessment (template)

An instance with several professionals and athletes may reach the threshold at which the
supervisory authority expects a DPIA for health data. Start from this and adapt it:

1. **Processing:** what is recorded (training, body weight, the catalogue above), who the athletes
   and professionals are, how many, where the server runs, which Coach provider if any.
2. **Purpose and legal basis:** training follow-up; explicit consent (art. 9.2.a) for health data,
   per agreement above.
3. **Necessity and proportion:** which scopes each professional really needs; whether `health` is
   needed at all; retention (`PRO_ACCESS_RETENTION_DAYS`).
4. **Risks to people:** unauthorised access by a professional or an admin, a leaked backup, a
   minor's data, the provider handling data outside the EEA, free text carrying health data.
5. **Measures:** the ones in this page; plus yours (volume encryption, access to the host,
   contracts with professionals and with the provider).
6. **Residual risk and decision:** who signed it off and when; review on any change of provider,
   notice version or hosting.

## If there is a breach

Roughly, and with your own contacts filled in:

1. **Contain:** rotate `./data/secret` (ends every session; the Coach credentials stored on the server stop decrypting and must be entered again), remove the leaked credential or
   host access, and stop the instance if needed.
2. **Assess:** what was exposed (the activity log and the access record help), how many people,
   whether health data was among it.
3. **Notify the supervisory authority within 72 hours** of becoming aware, if there is a risk to
   people; and **the people affected without undue delay** if the risk is high (health data
   usually makes it so).
4. **Record** what happened, what you did and why, whether you notified or not.
5. **Learn:** fix the cause and update this assessment.
