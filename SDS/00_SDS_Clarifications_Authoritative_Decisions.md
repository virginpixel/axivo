# Axivo Software Design Specification

# Document 00 -- SDS Clarifications & Authoritative Decisions (Version 1.0)

## Purpose

This document resolves ambiguities and conflicting statements that may
exist in the Software Design Specification (SDS).

If any SDS document conflicts with this document, **Document 00 shall
take precedence**.

------------------------------------------------------------------------

# 1. Product Scope

Axivo Version 1 is an internal IT Service Management platform.

Features explicitly marked as future are **not** included unless this
document states otherwise.

------------------------------------------------------------------------

# 2. Authentication

Version 1 supports:

-   Local Authentication

Version 1 does **not** include:

-   Microsoft Entra ID
-   Azure AD
-   Google Login
-   Apple Login
-   LDAP
-   Active Directory Login
-   SAML
-   OAuth Login
-   Multi-Factor Authentication (MFA)

Staff accounts (Document 26) sign in with a one-time code sent to their
email instead of a password. Axivo makes and checks the code itself, so
this is still local authentication. It is not MFA and not an outside
login provider. All other accounts sign in with a username and
password.

------------------------------------------------------------------------

# 3. APIs

Version 1 does **not** expose a public REST API.

All communication is internal between the frontend and backend.

Document 18 describes the internal service architecture only.

No external API gateway, SDK, GraphQL or third-party developer API shall
be implemented.

Ticketing (Document 26) calls out to the Telegram Bot API (long
polling, no webhook). This is an outgoing connection from the worker.
Axivo still exposes no API and needs no public endpoint for it.

------------------------------------------------------------------------

# 4. Workflow Architecture

Each published Form is linked to exactly one Workflow.

Each submitted request creates a new Workflow Instance.

If multiple applications are requested in one submission:

-   Every application receives its own Workflow Instance.
-   Every instance is created from the Form's assigned Workflow.
-   Approval progress is tracked independently.

Workflow Definitions may be reused by multiple forms.

Workflow Instances are never shared.

------------------------------------------------------------------------

# 5. Approvers

The following users **do not require portal accounts**:

-   Department Heads
-   Assistant Department Heads
-   HR
-   General Manager

These users approve requests through secure email approval links.

Only the following users require Axivo portal accounts:

-   System Administrator
-   IT Administrator
-   IT Support
-   Read Only
-   Staff (added 20 December 2026): employees IT turns on, one by one,
    to raise tickets and submit request forms (Document 26). Staff see
    only their own tickets and requests.

Approvers are not given accounts for approving. A Department Head who
also has Staff access still approves from the email link.

------------------------------------------------------------------------

# 6. People

Changed 20 December 2026. Request forms are no longer public. They
need sign-in, so the Requester is always the signed-in person and
always exists in People.

The Requested For person may still not exist in People, for example a
new joiner or a contractor. Coordinators and supervisors submit those
requests for them.

Matching should be attempted where possible.

If the Requested For person has no match:

-   The request proceeds normally.
-   People records may be created later during IT implementation if
    required.

Approval links and acknowledgement links still work without sign-in.

Added 20 December 2026. Nobody approves their own request. If the
Requester or the Requested For person is an approver at any step of
the workflow (directly or through a delegation), the request cannot be
submitted; someone else raises it, or IT changes the approver. If a
party becomes an approver after submission, they are left out of that
step. When nobody else is left, the step waits and administrators get
the "no approvers" alert.

------------------------------------------------------------------------

# 7. Permissions

Version 1 uses Role-Based Access Control (RBAC).

Permissions are assigned to Roles.

Users receive permissions only through assigned Roles.

Per-user permission overrides are **not** supported in Version 1.

Property access (decided 21 December 2026) is a per-account setting
for which properties a person works at: their own company, plus any
others they are given, or All properties (including ones added later).
The role is what a person can do; property access is where. It limits
data, not actions, so it is not a permission override, and the roles
did not change. It replaces the earlier "Ticket properties" setting
(Document 26): one list now covers tickets and every other record.

- A System Administrator always covers every property and cannot be
  limited.
- All properties is scope only. An IT Administrator with All properties
  sees and works every property's records, but authority that comes
  from the role stays with the System Administrator role: giving that
  role, restoring a backup, first-run setup and maintenance.
- Sharing between companies (decided 22 December 2026): a license, an
  application, a credential set or a request form can be for one company,
  for chosen companies, or for all. Wherever "all companies" is offered,
  chosen companies are too. Only the companies picked can see or use it.
  Shared licenses and applications are changed by the company that owns
  them. Shared credential sets and forms are changed only by someone whose
  property access covers every company they serve.
- Property access is set on the person's account in People, by someone
  with people.accounts.manage. You can only give properties you cover
  yourself, only someone who covers every property can give All
  properties, and nobody changes their own. An account covering a
  property you do not cover is not yours to change.
- Lists show a property filter and a company column to anyone who
  covers more than one property. A property typed into a page or report
  address that the user does not cover is ignored.

Roles & Permissions (decided 21 December 2026): Settings has a page that
lists the five roles, what each is for and how many people hold it, and
a grid of every permission against every role.

- A System Administrator ticks and unticks permissions for IT
  Administrator, IT Support and Read Only. Each save is in the audit
  log with what was added and removed. It applies on each person's next
  page.
- System Administrator always has every permission and covers every
  property. Staff only raise tickets. Neither can be changed, so nobody
  can lock themselves out.
- Updates grant each default permission once. A permission an admin
  removed stays removed after an update. A permission that is new in a
  release is still given to the roles it is meant for.
- There are no custom roles in this version.

Checked on the server (decided 21 December 2026, after a review of every
action):

- Every action checks its permission itself. Hiding a button is never
  the only guard. A test calls every action as Staff, Read Only, IT
  Support and IT Administrator and expects a refusal wherever the role
  lacks the permission. A new action without a check fails that test.
- Company scope (Document 05) is checked in every action, not only on
  the pages: anyone who does not cover every property can only change
  records of the properties they cover. Another property's record is
  answered as "not found". Shared applications and licenses can be
  given to people at your properties. Moving a person or an asset away
  starts from a property you cover.
- Accounts: nobody changes their own role. Only someone who holds every
  permission of a role can give it, or reset the password of, disable,
  delete or change an account that has it. So only a System
  Administrator can create, promote to, or touch a System
  Administrator.
- Property access follows the rules above. Report filters drop a
  property the user does not cover, so a typed address cannot widen a
  report or its export.
- Vendors, manufacturers and models can be added from a form by anyone
  who manages the records that use them: assets (manufacturers and
  models), and assets, contracts, licenses, budgets or applications
  (vendors). A vendor can be added with its contact. By
  default that is IT Administrators. Editing and deleting them stays
  with settings.manage (decided 21 December 2026).
- Budgets follow company scope too: anyone who does not cover every
  property sees only their properties' lines and their share of lines
  shared with others, and changes only lines paid wholly by properties
  they cover (Document 25).

------------------------------------------------------------------------

# 8. Forms

Every published Form:

-   Has one Workflow.
-   Supports unlimited fields.
-   Supports versioning.
-   Supports conditional visibility.
-   Generates immutable submissions.

Published versions cannot be modified.

------------------------------------------------------------------------

# 9. Contracts

Contracts are standalone business records.

Contracts may optionally link to:

-   Vendors
-   Applications
-   Licenses
-   Assets

Contracts are not part of Request Workflows.

------------------------------------------------------------------------

# 10. Testing

Document 20 describes the software development and QA process.

It is **not** an Axivo application module.

------------------------------------------------------------------------

# 11. Future Features

The following are **out of scope for Version 1**:

-   Microsoft Entra ID
-   LDAP
-   Active Directory Authentication
-   SAML
-   OAuth
-   MFA
-   External REST APIs
-   GraphQL
-   Public SDKs
-   Kubernetes
-   Multi-region deployment
-   High Availability clustering
-   Blue/Green deployments
-   AI-assisted features
-   Machine Learning
-   Predictive analytics
-   Self-healing infrastructure
-   Windows Server deployment
-   Scheduled reports
-   Custom report builder
-   Infrastructure-as-Code

------------------------------------------------------------------------

# 12. Deployment

Version 1 target deployment:

-   Ubuntu Server
-   Docker Compose
-   PostgreSQL
-   Self-hosted
-   Cloudflare Tunnel
-   Single production instance

High Availability is not required.

------------------------------------------------------------------------

# 13. Additional SDS Documents

The official SDS includes:

-   Document 22 -- Forms & Form Builder
-   Document 23 -- Contracts & Agreements
-   Document 24 -- Infrastructure & Credential Vault
-   Document 25 -- IT Budgets (OPEX and CAPEX)
-   Document 26 -- Ticketing

------------------------------------------------------------------------

# 14. Infrastructure Register and Credential Vault

Added to scope on 17 November 2026 at the owner's request. This
overrides the "Finance" and "Procurement" exclusions in Document 01
only as far as described here and in Document 24.

The Infrastructure module records the IT estate itself, separate from
the assets issued to people:

-   Network devices (switches, firewalls, routers, wireless
    controllers) and servers & hosts (physical servers, virtual
    machines, NAS, appliances), classified by configurable device
    types.
-   Each device belongs to one company and may sit at a nested
    location. A virtual machine may name the host it runs on.
    Servers may list the Applications that run on them.
-   A credential vault. One credential set (username + password) may
    be shared by many devices. Passwords are encrypted at rest,
    never shown in lists or exports, and only revealed on demand to
    holders of `infrastructure.credentials.reveal`. Every reveal is
    audited. That permission is granted to System Administrators by
    default.
-   Spreadsheet import with a preview step. Logins found in an
    imported sheet are encrypted on the server and grouped into
    credential sets; they are never sent back to the browser.
-   Connections and a topology map (added 17 November 2026): each
    cable is recorded as a port on one device to a port on another,
    typed by hand or imported from a neighbour table (CDP/LLDP, such
    as the discovery workbook's Neighbours sheet). The map shows which
    switch connects to which and from which port, and flags a device
    whose ports lead back to itself (a loop). Importing a neighbour
    table only reads a file.
-   Configuration backups (added 18 November 2026): every night, at
    an hour set in Settings, the worker logs in over SSH to each
    active network device that has an SSH login linked, runs only
    read-only `show` commands, and keeps an encrypted copy of the
    running configuration whenever it changes. Model, serial number
    and firmware in the register are updated from what the device
    reports. Saved configurations hold keys and password hashes, so
    opening or downloading one needs `infrastructure.configs.view`
    (System Administrators and IT Administrators by default) and is
    audited. This is the only place Axivo logs in to a device; it
    never changes a device's configuration.
-   Devices and assets (added 18 November 2026): a device may be
    linked to one asset, one to one. The asset keeps tag, purchase,
    warranty and disposal; the device keeps how it is wired and
    configured. A device can create its asset, link an existing one
    by tag, serial number or name, or have none. Devices already in
    the register can be linked in bulk (same serial number first,
    then same name, else a new asset).

-   IP & VLAN plan (added 18 November 2026): each company's VLANs
    (ID 1-4094, name, purpose, status Active / Reserved / Not in use)
    and IPv4 subnets (network and prefix, gateway, DHCP relay, VLAN,
    location). Sizes and usable ranges are calculated, never typed.
    IP addresses are recorded per company as Used or Reserved, with
    DNS name, MAC address and vendor, the switch and port they were
    seen on, and the device they belong to. A subnet's page shows a
    map of its addresses and any subnet it overlaps (no usage figure
    and no "next free address": they could not be kept accurate). A
    subnet can be read nightly, or on demand, from the ARP table of the
    switch that routes it, read-only like the configuration backup;
    addresses found are recorded with their MAC address and when last
    seen, never removed, and shown faded after 30 days unseen; any IP can be looked up to find its subnet and
    VLAN. The discovery workbooks ("VLAN plan" and "Live devices"
    sheets) import as they are. IPv6 is out of scope for now.

-   IT budgets: OPEX and CAPEX (added 18 November 2026, Document 25).
    This brings yearly IT budgeting into scope, which Document 01 had
    left out with Finance and Procurement; accounting, purchasing and
    spend tracking stay out. One OPEX and one CAPEX budget per year,
    in USD. Each line is split between companies by percentage and a
    company's totals count only its share. OPEX lines are spread
    evenly over the twelve months unless amounts per month are given.
    CAPEX lines carry quantity, unit price, associated cost, priority,
    CAPEX type, required quarter and justification. A budget moves
    Draft → Submitted → Approved; only a draft can be changed, and
    returning or reopening one needs a reason. Every step is audited;
    there are no saved revisions. Budgets are organisation-wide: a
    holder of `budgets.view` sees every company's share. Lines can be
    copied from an earlier year and imported from the IT OPEX sheet
    and the CAPEX wish list as they are. No export in the corporate
    template layout.

Built-in network discovery remains a future module (Document 01).

------------------------------------------------------------------------

# 14a. Application Register (decided 2 December 2026)

Applications are one register, not two modules. Every application the
properties use is recorded once, with its purpose, the properties using
it, how it is hosted, its link, its vendor contact, its contracts and
cost, and optionally the OPEX line that pays for it (Document 08
Chapter 15). A "Can be requested" setting decides whether it is also
offered in request forms with access roles and assignments; existing
applications start with it on. The existing Applications page is not
renamed.

Decisions:

-   One purpose per application. A property that needs its own entry
    adds a company application instead of using the shared one.
-   Cost comes from the linked contracts unless an amount is typed in on
    the application, which takes its place.
-   Contact is the vendor's support contact only.
-   Linking an OPEX budget line is optional.
-   Integrations between applications (FIAS, OHIP, email, SFTP and
    others, kept as a list in Settings) are recorded once and shown on
    both applications.

------------------------------------------------------------------------

# 14b. Ticketing (decided 20 December 2026)

Axivo includes ticketing for IT problems (Document 26). Tickets are a
separate module from Requests: no approvals, no workflow.

Decisions:

-   Staff sign in with an email code. IT turns access on per person.
-   The person picks the property when raising a ticket. It goes to that
    property's queue. Any IT user with that property can acknowledge
    it, which assigns it to them.
-   IT works the tickets of the properties its account covers (§7,
    property access). The Tickets page filters by property and starts
    on all of them.
-   Statuses: New, Acknowledged, In progress, On hold, Completed,
    Cancelled. Completed is closed. The requester can reopen within 7
    days, or raise a new ticket linked to the old one.
-   IT can log tickets for people who phone, walk in or email, such as
    the General Manager. There is no VIP flag.
-   Telegram: the group or channel stays quiet. It gets the new ticket
    with an Acknowledge button, and a short line when it is completed
    (who and how long). Everything else goes to the assignee's private
    chat with the bot: hold, resume, complete, the requester's comments,
    and replies back to the requester. There is no Start button in
    Telegram (decided 2026-12-21).
-   Replying to ticket emails is left for later. New emails do not
    create tickets.
-   Times are measured only. No targets or escalations in this version.
-   Categories come from a Settings list. Applications are picked from
    the Application register; anything else can be typed.
-   Request forms move behind sign-in (§6).

------------------------------------------------------------------------

# 14c. Shared Accounts (decided 23 December 2026)

A mailbox or sign-in that several people use is a shared account, not a
person. It holds license seats of its own (Document 10 Chapter 4).

-   It sits in a tab under Licenses and uses the license permissions.
-   It lists everyone who uses it. They are equal: nobody owns it. The
    list can be empty until IT knows who they are.
-   When one of them leaves, their clearance cannot be completed until IT
    confirms that the password and MFA are reset and the others have the
    new details. The same is asked when somebody is taken off the list at
    any other time. Axivo records this; it never stores the password.
-   A leaver's own mailbox can be kept for the replacement. The clearance
    moves its license to an account on hold, which still uses the seat,
    and IT gives it to the replacement later (Document 11 Chapter 7).
    It becomes their own and their primary email, or a shared mailbox
    that changes nobody's primary email.
-   IT is warned when a shared account is, or becomes, somebody's primary
    email, because credentials, sign-in codes and approval links go
    there. It can still be saved: some staff only have that address.
-   An account on hold is flagged after 60 days. A new person in the same
    position and department gets a hint about it, never more than a hint:
    IT can give it to anyone.

------------------------------------------------------------------------

# 15. Authority

This document supersedes conflicting statements elsewhere in the SDS.

Priority order:

1.  Document 00 -- SDS Clarifications & Authoritative Decisions
2.  Business Requirements
3.  Software Design Specification
4.  Industry Best Practice

## End of Document 00.
