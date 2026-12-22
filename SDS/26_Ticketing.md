# Document 26: Ticketing

Added 20 December 2026. Scope recorded in Document 00 §14b.

## Purpose
Let staff report IT problems from their phone or computer and follow
them to the end. IT picks tickets up from their property's queue, works
them from Axivo or from Telegram, and every step is timed and recorded.
Requests (Document 09) stay for things that need approval, such as
access and equipment. Tickets are for "something is not working" and
need no approval.

## Who uses it
| Who | Account | What they do |
|---|---|---|
| Staff | Staff role, email code sign-in | Raise tickets, follow their own tickets, submit request forms, follow their own requests |
| IT Support, IT Administrator | Existing accounts | Everything Staff can do, plus work tickets for their properties |
| System Administrator | Existing account | All of the above, plus ticket settings, categories and Telegram setup |
| Read Only | Existing account | Everything Staff can do, plus see tickets and reports for their properties |
| Approvers (Department Heads, HR, GM) | None | Unchanged: approve requests from email links |

## Staff sign-in
- IT turns ticket access on and off with a switch on the person's page,
  or turns it on for several people at once from People. Nobody gets
  access automatically. Off disables the Staff account.
- A Staff account has no password. The person enters their email or
  employee ID, gets a 6-digit code by email, and types it in.
- The code works once, for 10 minutes. Five wrong tries cancel it. At
  most 3 codes per person in 15 minutes.
- The sign-in page always answers "If you have access, a code is on its
  way", so it does not tell anyone which addresses exist.
- Access turns off by itself when the person is made inactive or their
  clearance is completed. IT can also turn it off.
- IT accounts keep signing in with a username and password.

## The staff page
One phone-friendly page at `/me`, after sign-in. The site root sends
signed-in people to their own home (Staff to `/me`, IT to the
dashboard) and everyone else to sign-in:
- **New ticket**
- **My tickets**: tickets raised by them or for them, ten to a page
- **Request forms**: the request forms (Document 22), at `/r`
- **My requests**: requests they raised or that are for them (Document 09
  Chapter 9)

IT accounts see the same page from a link in the sidebar.

## Raising a ticket
| Field | Notes |
|---|---|
| Property | Required. Starts on the person's own company. Decides which queue the ticket goes to. |
| Category | Required. From Settings → Ticket categories. |
| Application | Shown when the category is Applications. Picked from the Application register, limited to applications that property uses. |
| Topic | Shown when the category is Other, or the application is not in the list. Free text. |
| Location | Optional. From Settings → Locations for that property. |
| Asset | Optional. "Which device?" from the devices assigned to the person. |
| Title | Required. One line. |
| Description | Required. |
| Photos | Optional. Up to 5 pictures (JPG, PNG, WEBP or GIF), 10 MB each and 24 MB in all. |
| For someone else | Optional. Pick a person from People. The ticket shows both names. |
| Related ticket | Set when the ticket is raised from an older ticket ("Still a problem? Raise a new ticket"). |

The requester cannot set priority. IT sets it.

## Ticket number
TKT-2026-000123: year, then a running number, like request numbers.

## Starting categories
Admins can rename, add, reorder and turn off categories in Settings.
- Applications (pick the application)
- Computer and laptop
- Printer and scanner
- Network and Wi-Fi
- Email
- Account and password
- Phone and extension
- TV and IPTV
- CCTV
- Audio and video (meeting rooms, events)
- New setup or move (new desk, new starter's PC)
- Other (type the topic)

## IT logging a ticket for someone
For phone calls, walk-ins and emails. IT fills the same form, picks who
it is for, and picks how it came in: Phone, Walk-in or Email. The
ticket records who logged it. IT can set the priority and acknowledge
it straight away.

## Priority
Low, Normal (default), High, Urgent. Set and changed by IT. Each
change is recorded.

## Statuses
| Step | From | To | Who | Note |
|---|---|---|---|---|
| Acknowledge | New | Acknowledged | IT for that property | No. The ticket is assigned to them. |
| Start | Acknowledged | In progress | Assignee | No |
| Put on hold | Acknowledged, In progress | On hold | Assignee | Required (waiting on user, vendor, parts) |
| Resume | On hold | In progress | Assignee | No |
| Complete | Acknowledged, In progress, On hold | Completed | Assignee | Required. Sent to the requester. |
| Reopen | Completed | New | Requester, or IT | Required. Within 7 days of completion. |
| Cancel | Any open status | Cancelled | Requester, or IT | Required for IT |

- Completed means closed. There is no separate Closed status.
- Reopen puts the ticket back in the queue as New, so anyone for the
  property can acknowledge it. The person who completed it is told
  (decided 2026-12-21).
- After 7 days a completed ticket cannot be reopened. The requester
  raises a new ticket from it instead, and it is linked as the related
  ticket. The 7 days can be changed in Settings.
- IT for that property can take a ticket, reassign it to another IT
  person who has that property, or put it back in the queue as New.
- Every step records who, when, from where (Axivo, Telegram or email)
  and the note.

## Property access for IT
- IT sees and works the tickets of the properties its account covers:
  the account's property access (Document 00 §7), which also covers
  every other record. A new account covers its own company. (This
  replaced the separate "Ticket properties" setting on 21 December
  2026.)
- This is a scope on data, not a permission. What a user can do still
  comes from their role (Document 00 §7).
- The Tickets page has a property filter. It starts on all of the
  user's properties.

## Comments
- The requester and IT can add comments and photos to an open ticket.
- IT can add internal notes that the requester does not see.
- A completed ticket takes no comments. The requester reopens it to
  talk about it again. IT can still add internal notes (decided
  2026-12-21).
- The completion note is optional. On hold and Cancel need a reason
  (decided 2026-12-21).
- A ticket raised from an old one starts with the title "REF: " and the
  old title.

## Notifications
| Event | Requester (email) | IT (in-app) | Telegram |
|---|---|---|---|
| Ticket raised | Confirmation with the number | IT for the property | Group: new post with Acknowledge |
| Acknowledged | Who is on it | - | Group post edited; assignee gets it privately |
| On hold | The reason | - | Group post edited |
| Comment from IT | The comment | - | - (can be sent from the private chat) |
| Comment from requester | - | Yes | Assignee, privately |
| Completed | The completion note, and how to reopen | - | Group post edited, plus one reply: who and how long |
| Reopened | The reason | IT for the property | A fresh group post with the reason; whoever completed it is told privately |
| Reassigned | Who is on it now | New assignee | Group post edited; both people told privately |
| Cancelled | The reason | Assignee | Group post edited |

The person who made a change is not emailed about it. Internal notes
never go to the requester or to Telegram.

## Replying by email
Not in this version. Ticket emails say to reply from the ticket page.
Adding email replies to tickets is a later phase; it needs the ticket
mailbox decided first.

## Telegram
The group or channel stays quiet. Work happens in each IT person's
private chat with the bot (decided 2026-12-21).

- A System Administrator creates a bot in BotFather and puts its token
  in Settings → Telegram. The token is stored encrypted.
- The bot is added to a Telegram group or channel. Settings holds one
  default chat, and each property can have its own chat instead. Chats
  the bot has been added to are listed there to pick from. A group the
  bot joined before Axivo was listening is listed once someone sends it
  a command there (for example /start@botname); the bot replies to say so.
- **Topics:** in a group with Topics turned on, "Create a topic for each
  property" makes one topic per property, named after it, and points
  each property at its topic (decided 2026-12-21). The bot must be an
  admin with Manage topics. Pressing it again only fills gaps. If a
  topic is deleted, posts go to the group itself. When Telegram gives a
  group a new id (turning on Topics does this), Settings follows it.
- The worker asks Telegram for updates (long polling). Axivo needs
  internet access out to Telegram, but no public address and no
  webhook.
- **Linking:** each IT user opens "Link Telegram" on My account, which
  opens a private chat with the bot using a one-time code (valid 15
  minutes). After that the bot knows which Axivo user taps a button.
  Unlinking is on the same page. Disabling the user unlinks them.

**In the group**
- **New ticket post:** number, property, location, category, title,
  requester, the first 300 characters of the description, a link to
  the ticket, and an **Acknowledge** button.
- When someone acknowledges (or IT assigns it), the post is edited to
  say who has it. Status changes edit the post quietly; they add no new
  messages.
- **Completed:** the post is edited, and one short reply goes under it:
  who completed it and how long it took (raised to completed; after a
  reopen, from the reopening, so time spent completed is not counted).
- Cancelled: the post is edited. No new message.
- When a ticket goes back to the queue (released or reopened), a fresh
  post with Acknowledge appears and the old post says so. A reopened
  ticket's post shows the reason.

**In the private chat**
- After acknowledging, the assignee gets the ticket with **On hold**
  and **Complete** (or **Resume** and **Complete** while on hold).
  There is no Start button in Telegram; completing from Acknowledged is
  allowed.
- On hold needs a reason; the bot asks, and the next message becomes
  it. Complete asks for an optional note, with a "Complete without a
  note" button. /cancel stops either. The question lapses after 15
  minutes.
- The requester's comments go to the assignee here.
- **Replying:** replying to one of the bot's messages about a ticket
  adds a comment, which is emailed to the requester as usual. Internal
  notes are only added in Axivo.
- Reassigned: the new assignee gets the ticket; the old one is told.
  Reopened: whoever completed it is told here.
- **Commands:** /mine (my open tickets), /open (the open queue for my
  properties), /ticket TKT-2026-000123, /cancel, /help.

**Rules**
- A tap from someone who is not linked, or who does not have that
  property, gets a short "You can't do this" pop-up and changes nothing.
- Photos are not sent to Telegram. Ticket text is, so the requester's
  name and description pass through Telegram. The bot never sends
  passwords, credentials or internal notes.
- Every Telegram action is recorded in the audit log as the linked user.

## Timing
Calendar time, no working hours and no targets in this version.
- Time to acknowledge: raised to acknowledged.
- Time to complete: raised to first completed.
- Time on hold: total time in On hold.
- Reopens: how many times a ticket was reopened.

## Reports
Reports → Tickets. Each report covers the properties the user covers,
filters by property and date range, and exports to CSV and Excel like
the other reports. They need tickets.view as well as reports.view, so
every IT role sees them, per-person figures included, and Staff do not.
- Tickets by Property, Person or Category: pick Group by (property,
  requester, department, category, application or IT person). Each row
  shows tickets, open, completed, cancelled, reopened, and the average
  time to acknowledge, to complete and on hold. Grouped by IT person,
  it is the tickets handled per person.
- Tickets Over Time: raised and completed each day, week or month. With
  no dates picked, the last 12 periods.
- Open Tickets and Their Age: every open ticket, oldest first.
- Repeat Requesters: people with more than one ticket in the dates
  picked. There is no fixed number; a wider range finds more.
- Repeat Assets and Applications: the same device or system with more
  than one ticket in the dates picked, and how many different people
  raised them.
- Reopened Tickets: how many times, the latest reason, and when.

The date range is on when the ticket was raised, except Reopened
Tickets (last reopened).

The dashboard has a Tickets card for anyone with tickets.view: open now,
new today, completed this week, average times to acknowledge and to
complete over the last 30 days, and raised and completed for the last
8 weeks.

## Request forms behind sign-in
- Request forms need sign-in, and so does submitting them. The
  requester's name, email, employee ID, department and position are
  filled in from their People record and can be changed.
- If the person has no department in People, they pick one, because it
  decides the Department Head approver.
- "Requested for" details are typed as before, for someone else such as
  a new joiner or a contractor. Coordinators and supervisors submit
  these for them. Picking them from People comes in phase 3.
- Emailed form links (`/r/<slug>`) ask for sign-in, then open the form.
- Approvers still approve from email links with no account.
  Acknowledgement links for credentials and handovers do not change.

## Permissions
| Permission | Staff | IT Support | IT Administrator | Read Only | System Administrator |
|---|---|---|---|---|---|
| tickets.submit | Yes | Yes | Yes | Yes | Yes |
| tickets.view | Own only | Their properties | Their properties | Their properties | All |
| tickets.work | No | Yes | Yes | No | Yes |
| tickets.manage | No | No | No | No | Yes |
| requests.submit | Yes | Yes | Yes | Yes | Yes |

tickets.manage covers ticket categories, ticket settings and Telegram.
Property access is set in People (people.accounts.manage).

## Audit
Raising, every status change, priority change, assignment, comment,
internal note, reopen, cancel, Telegram link and unlink, sign-in codes
sent and used, and settings changes are recorded in the audit log.

## Phases
1. Staff sign-in, tickets, statuses, IT queue, comments, emails and
   in-app alerts, logging for someone, request forms behind sign-in.
2. Telegram.
3. My requests (done), and picking "Requested for" from People.
4. Reports and the Tickets dashboard.
5. Later: replying by email.

Each phase can be released on its own.
