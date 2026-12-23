# Axivo Software Design Specification

# Document 10 - Licenses

## Chapter 1 - Licenses Module Overview

### Purpose

The Licenses module manages software licenses, subscriptions and entitlement tracking across all companies.

It records purchases, assignments, renewals and availability while integrating with Applications, People and Contracts.

---

### Objectives

- Centralize license management
- Track subscription and perpetual licenses
- Monitor license utilization
- Prevent over-assignment
- Support renewals and expiry tracking
- Preserve assignment history

---

### Module Scope

The module manages:

- License Definitions
- Subscription Licenses
- Perpetual Licenses
- License Assignments
- Renewal History
- Availability Tracking

---

### Relationships

Licenses integrate with:

- Companies
- Applications
- People
- Contracts
- Requests
- Reporting

---

### Design Principles

- Licenses belong to one Company.
- License history is immutable.
- Assignments are fully auditable.
- Renewals preserve historical pricing.

End of Chapter 1.


---

## Chapter 2 - License Definitions

### Purpose

License Definitions store the master record for every software license managed within Axivo.

---

### Core Fields

- Company
- Application
- License Name
- License Type
- Vendor
- License Key (optional)
- Active Status

---

### License Types

Supported types:

- Subscription
- Perpetual

Future types may be added without changing the data model.

---

### Relationships

Each License Definition belongs to:

- One Company
- One Application

A License Definition may have:

- Multiple Purchases
- Multiple Assignments
- Multiple Renewals

---

### Business Rules

- License names must be unique within the Company.
- Disabled licenses cannot receive new assignments.
- Historical records remain unchanged.

---

### Audit

Audit events:

- Create
- Update
- Enable
- Disable

End of Chapter 2.

---

### Availability

A license belongs to one company and is available to:

- That company only
- That company and other companies picked by name
- All companies

Seats go only to people of the companies it is available to, whether assigned by hand or by a request. The owning company manages the license and sees every seat; a company it is shared with sees and assigns its own people's and shared accounts'. A company cannot be taken off while its people or shared accounts still hold seats.

---

## Chapter 3 - License Purchases

### Purpose

License Purchases record every acquisition of software licenses.

Each purchase remains permanently associated with its License Definition.

---

### Purchase Fields

- License Definition
- Purchase Type
- Quantity Purchased
- Purchase Date
- Start Date (Subscription)
- Expiry Date (Subscription)
- Purchase Price
- Currency
- Supplier
- Purchase Reference (optional)

---

### Purchase Types

Supported:

- New Purchase
- Renewal
- Additional Seats

---

### Business Rules

- Subscription licenses require Start and Expiry dates.
- Perpetual licenses require Purchase Date only.
- Purchase quantities cannot be negative.
- Historical purchase records cannot be edited after completion except through controlled administrative corrections.

---

### Availability

Available licenses are calculated as:

Purchased Quantity − Active Assignments

The system shall prevent over-assignment.

---

### Audit

Audit events:

- Purchase created
- Purchase updated
- Renewal recorded

End of Chapter 3.

---

## Chapter 4 - License Assignments

### Purpose

License Assignments record which employees and shared accounts consume software licenses.

Assignments preserve complete historical ownership.

---

### Assignment Fields

- Employee or shared account (exactly one)
- License
- Application
- Assignment Date
- Assignment Status
- Assigned By
- Notes (optional)

---

### Assignment Status

Supported values:

- Pending
- Active
- Suspended
- Removed

Historical assignments are never deleted.

---

### Business Rules

- Only active employees and open shared accounts may receive new licenses.
- A shared account holds at most one seat of a license.
- Available license count must be greater than zero before assignment.
- A removed assignment immediately returns the license to the available pool.
- Historical assignments remain visible.

---

### Shared Accounts

A shared account is a mailbox or sign-in several people use, such as a reservations inbox. It uses a seat like a person does.

- Fields: name, email (unique within its company), company, department (optional), the people who use it.
- It uses one seat of a license however many people use it.
- Only active employees can be added. They can be from another company. Who used it, from when until when, is kept.
- Taking somebody off needs confirmation that the password and MFA are reset and that those who stay have the new details, or that the person was listed by mistake.
- It is in use, on hold or closed. Closing it takes everyone off and frees its licenses. A closed account can be reopened.
- It can move to another company only if that company may use every license it holds.
- It cannot be deleted while it holds a license.
- A person, department or company cannot be deleted while shared accounts still depend on it.
- When somebody who uses it leaves, their clearance settles it (Document 11 Chapter 7).
- Requests give licenses to people only.
- Managing shared accounts needs `licenses.manage`; giving them a seat, giving one to a replacement, or closing one that holds a license needs `licenses.assignments.manage`. Changing the replacement's primary email also needs `people.manage`, and giving one as a shared mailbox needs `licenses.manage`. Company access applies as it does to people.

---

### Shared Mailboxes As Primary Emails

A primary email gets credentials, sign-in codes and approval links, so everyone who uses a shared account that is somebody's primary email can read them. The form warns and is saved only once that is confirmed:

- when a person is added, from People, a quick window or a request, or their primary email changes, or a mailbox is given to them, and the address is a shared account in use
- when a shared account is added, gets another address, comes off hold or gets users, and its address is an active person's primary email

An account whose only user is that same person needs no warning. It is a warning and not a block, because some staff only have the shared address.

---

### Accounts On Hold

An account on hold has no users and blocked sign-in. It keeps its licenses, and so its seats, for whoever replaces the last person.

- One is made when a clearance keeps the leaver's license, when the last user of a shared account leaves, or by hand.
- It records who had it, their position and since when it is on hold.
- Giving it to a replacement asks who will read the mailbox, with nothing chosen beforehand:
  - Only one person: its licenses move to that person without needing a free seat, and the renamed address becomes their primary email. The account is then finished and shows who has it.
  - Shared, or an extra mailbox: it becomes a shared account in use with the people listed, keeps its licenses, and nobody's primary email changes.
- Any active employee can get it as their own, unless their company cannot use its licenses or they already hold the same license.
- After 60 days on hold it is flagged in the list, and the Shared accounts tab shows how many are.
- A new person in the same position and department gets a hint in the form and on their profile, until they hold the license.

---

### Availability Calculation

Available Licenses = Purchased Licenses − Active Assignments

The system shall prevent license over-allocation.

---

### Audit

Audit events:

- License assigned
- Assignment updated
- Assignment suspended
- Assignment removed
- License moved to another holder
- Shared account created, updated, users changed, put on hold, taken off hold, given, closed, reopened or deleted

End of Chapter 4.

---

## Chapter 5 - Renewals & Expiry Management

### Purpose

This chapter defines how subscription licenses are renewed and monitored throughout their lifecycle.

---

### Renewal Information

Each renewal records:

- License
- Renewal Date
- New Start Date
- New Expiry Date
- Quantity
- Price
- Currency
- Supplier
- Notes (optional)

---

### Expiry Monitoring

The system shall monitor:

- Expired licenses
- Licenses expiring soon
- Renewals due

Reminder periods shall be configurable.

---

### Notifications

Notifications may be sent to:

- IT Administrators
- Assigned recipients
- Procurement (optional)

Notifications are generated before and after expiry based on configuration.

---

### Business Rules

- Only Subscription licenses require renewal.
- Perpetual licenses do not expire.
- Renewals preserve previous purchase history.
- Renewals update future availability without modifying historical records.

---

### Audit

Audit events:

- Renewal created
- Renewal updated
- Expiry reminder sent
- License expired

End of Chapter 5.

---

## Chapter 6 - Contract Integration

### Purpose

This chapter defines how software licenses integrate with the Contracts module.

---

### Contract Relationships

A License may optionally reference one Contract.

A Contract may cover:

- One License
- Multiple Licenses
- One Vendor
- Multiple Vendors (future)

---

### Shared Information

The License module may inherit:

- Supplier
- Renewal Date
- Contract Expiry
- Pricing
- Billing Frequency

Contract records remain the authoritative source.

---

### Renewal Behaviour

When a linked Contract is renewed:

- Contract history is updated.
- Related licenses reflect the new renewal period.
- Historical license purchases remain unchanged.

---

### Business Rules

- Contracts are optional.
- Removing a contract link does not delete license history.
- Contract expiry notifications complement license expiry notifications.

---

### Audit

Audit events:

- Contract linked
- Contract unlinked
- Contract renewal synchronized

End of Chapter 6.

---

## Chapter 7 - License Request Integration

### Purpose

This chapter defines how license assignments integrate with the Requests module.

---

### Request Flow

1. A requester submits one or more application requests.
2. The workflow completes all required approvals.
3. IT implements the requested access.
4. If the application requires a license, a License Assignment is created.
5. Available license count is updated automatically.

---

### Validation

Before assignment:

- License must exist.
- License must be active.
- Available quantity must be greater than zero.
- Employee must be active.

Requests fail gracefully if insufficient licenses are available.

---

### Workflow Behaviour

License assignment occurs during the IT Implementation stage after final approval.

No license is reserved before approval.

---

### Business Rules

- One request may assign multiple licenses.
- Each license assignment is audited.
- Historical assignments remain unchanged after removal.

---

### Audit

Audit events:

- License requested
- License assigned
- Assignment failed
- Availability updated

End of Chapter 7.

---

## Chapter 8 - Administration & Configuration

### Purpose

This chapter defines administrative management of licenses.

---

### Administration Features

Authorized administrators may:

- Create License Definitions
- Record Purchases
- Record Renewals
- Assign Licenses
- Remove Assignments
- Link Contracts
- Disable Licenses

---

### Validation

Before saving:

- Required fields validated
- Company consistency verified
- Purchase quantities validated
- Expiry dates validated
- Duplicate license names prevented

Server-side validation is mandatory.

---

### Availability Dashboard

The module shall display:

- Purchased
- Assigned
- Available
- Expiring Soon
- Expired

Values update automatically after assignment changes.

---

### Audit

Audit events:

- License modified
- Purchase recorded
- Assignment changed
- Contract linked
- Renewal recorded

End of Chapter 8.

---

## Chapter 9 - Search, Reporting & Analytics

### Purpose

This chapter defines reporting and analytical capabilities for license management.

---

### Search

Support searching by:

- License Name
- Application
- Employee
- Vendor
- License Key
- Company

Search shall be case-insensitive.

---

### Filters

Available filters:

- Company
- License Type
- Vendor
- Assignment Status
- Expiry Status
- Date Range

Filters may be combined.

---

### Reports

Standard reports include:

- License Utilization
- Available vs Assigned
- Expiring Licenses
- Expired Licenses
- License Costs
- Assignments by Application
- Vendor Summary

---

### Export

Authorized users may export filtered reports.

Supported export formats are configurable.

---

### Audit

Audit events:

- Report generated
- Export completed

End of Chapter 9.

---

## Chapter 10 - Validation, Permissions & Security

### Purpose

This chapter defines the security controls, validation rules and permission model for the Licenses module.

---

### Validation Rules

Before any license operation is completed, the system shall validate:

- Required fields
- Company ownership
- Valid Application reference
- Valid License Definition
- Positive purchase quantities
- Available license count before assignment
- Valid renewal dates
- Active employee for assignments

Server-side validation is mandatory.

---

### Permissions

System Administrator:
- Full access

IT Administrator:
- License management access where permitted

IT Support:
- Assignment management only where granted

Read Only:
- View only

---

### Security

Every create, update, assignment, renewal and removal action shall:

- Verify authentication
- Verify authorization
- Validate all input
- Record an immutable audit event

License keys shall be protected from unauthorized disclosure.

---

### Acceptance Criteria

- Over-allocation is prevented.
- Unauthorized modifications are rejected.
- License history is preserved.
- Audit records remain complete.

End of Chapter 10.

---

## Chapter 11 - License Lifecycle Management

### Purpose

This chapter defines how software licenses progress throughout their operational lifecycle.

---

### Lifecycle States

A License Definition may progress through:

- Draft
- Active
- Suspended
- Expired
- Retired

Purchase records and assignment history remain permanent.

---

### Assignment Lifecycle

Individual license assignments may transition through:

- Pending
- Active
- Suspended
- Removed

Removing an assignment returns the license to the available pool while preserving historical ownership.

---

### Retirement

When a license is retired:

- New purchases are prevented.
- New assignments are prevented.
- Existing historical assignments remain available.
- Historical reports remain unchanged.

---

### Business Rules

- Perpetual licenses never expire automatically.
- Subscription licenses may expire but remain visible historically.
- Retired licenses cannot be reactivated without administrative approval.

---

### Audit

Audit events:

- License activated
- License suspended
- License expired
- License retired
- Assignment removed

End of Chapter 11.

---

## Chapter 12 - Integration & Automation

### Purpose

This chapter defines how the Licenses module integrates with other Axivo modules and future automation platforms.

---

### Module Integrations

The Licenses module integrates with:

- Applications
- People
- Requests
- Contracts
- Notifications
- Reporting
- Audit

---

### Automation

The system may automatically:

- Calculate available licenses
- Update assignment counts
- Trigger renewal reminders
- Create renewal tasks
- Notify administrators of low availability

All automation shall respect authorization rules.

---

### Future Integrations

The design supports future integration with:

- Microsoft 365
- Microsoft Entra ID
- Google Workspace
- Adobe Admin Console
- Vendor licensing portals
- Procurement systems

---

### Business Rules

- Automated synchronization shall never overwrite historical records.
- Failed integrations shall not corrupt license assignments.
- Manual administrative control is always available.

---

### Acceptance Criteria

- Integrations operate independently.
- Automation preserves audit history.
- Historical license data remains unchanged.

End of Chapter 12.

---

## Chapter 13 - Governance, Reporting & Module Completion

### Governance

The Licenses module is the authoritative source for software licensing information within Axivo.

All license purchases, assignments and renewals shall be managed through this module.

---

### Governance Principles

The module shall:

- Preserve complete purchase history.
- Preserve assignment history.
- Prevent over-allocation.
- Maintain company isolation.
- Record every administrative action.

---

### Operational Reporting

Standard governance reports include:

- License compliance
- License utilization
- Expiring subscriptions
- Vendor expenditure
- Unassigned licenses
- Assignment history

---

### Future Expansion

The architecture supports future capabilities including:

- Automatic vendor synchronization
- Cost centre allocation
- Department chargeback
- Consumption forecasting
- SaaS usage analytics

---

### Acceptance Criteria

Document 10 is complete when:

- License lifecycle is fully documented.
- Assignment tracking is complete.
- Renewal management is defined.
- Security and validation requirements are satisfied.
- Reporting and governance requirements are complete.

## End of Document 10.

---

## Chapter 14 - Final Acceptance & Future Compatibility

### Future Compatibility

The Licenses module is designed to support future licensing models without changing the core architecture.

Future capabilities may include:

- Named and concurrent licensing
- Device-based licensing
- Automatic seat reclamation
- Vendor API synchronization
- AI-driven renewal forecasting
- Cost optimization recommendations

---

### Design Principles

Future enhancements shall:

- Preserve purchase history
- Preserve assignment history
- Maintain backward compatibility
- Respect company isolation
- Reuse existing audit mechanisms

---

### Final Acceptance Criteria

Document 10 is accepted when:

- License definitions are fully documented.
- Purchase, renewal and assignment lifecycles are complete.
- Availability calculations are defined.
- Security and validation requirements are complete.
- Reporting and governance requirements are satisfied.

## End of Document 10.