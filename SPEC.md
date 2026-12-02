# Expense Tracker — Feature Specification

## 1. Overview

A personal expense tracking application designed for users who primarily use credit cards. The system focuses on importing transaction data, enriching it with AI-powered web search, and organizing expenses into projects with budget goals.

## 2. Core Concepts

### 2.1 Transactions

A transaction is any financial movement, either from a credit card statement or a bank account (checking account / עו"ש).

**Fields:**
- Date
- Amount (positive = expense, negative = income)
- Description (merchant name or transfer description)
- Notes (additional info from the statement, e.g., Bit payee name)
- Source (`credit` | `bank`)
- Card (optional, for credit card transactions)
- Project (optional)
- Category (original from card issuer or user-defined)
- Merchant enrichment data (display name, website, description)

### 2.2 Cards

Credit cards belonging to the user. Supports multiple cards with per-card and unified views.

**Fields:**
- Last 4 digits
- Name (e.g., "Max Executive")
- Issuer (Max, Cal, Isracard, Amex)
- Color (for UI)

### 2.3 Projects

Logical groupings for expenses related to a specific life project or asset.

**Examples:**
- Motorcycle
- Car
- Side business experiment
- Home renovation
- Trip to Europe

**Fields:**
- Name
- Color
- Icon
- Active status

### 2.4 Goals

Budget targets that can be applied to projects or overall spending.

**Types:**
- **Project Budget**: Target amount for a specific project
- **Monthly Spending Limit**: Overall monthly expense cap

**Fields:**
- Name
- Type (`project` | `monthly`)
- Target amount
- Period
- Associated project (if applicable)

### 2.5 Relationship Rules

Rules for automatically categorizing repeated transfers, primarily Bit transfers.

**Example:** All transfers to "שי קמחי" → category "Private Teacher" + project "Education"

**Fields:**
- Payee name
- Category
- Project
- Match exact amount (boolean)

## 3. Features

### 3.1 Credit Card Import

**User Flow:**
1. User downloads Excel/CSV from their credit card provider
2. User uploads the file
3. System parses the file and extracts transactions
4. System detects duplicates (by file hash and transaction hash)
5. Transactions are saved to the database
6. User can review and assign projects

**Supported Formats:**
- Excel (.xlsx) from Max, Cal, Isracard, Amex
- CSV (generic)

**Duplicate Detection:**
- File-level: SHA-256 hash of the uploaded file
- Transaction-level: Hash of (date + amount + description + card)

### 3.2 Bank Transfer Import (עו"ש)

**Two Methods:**

1. **File Import**
   - Upload bank statement (Excel/CSV)
   - System identifies it as a bank statement
   - Transactions are imported with `source = 'bank'`

2. **Manual Entry**
   - User clicks "Add Transaction"
   - Fills: date, amount, description, direction (in/out), project
   - Saved immediately

### 3.3 AI Merchant Enrichment

When a transaction is imported, the system can enrich the merchant information:

**Process:**
1. Extract merchant name from the transaction description
2. Perform web search for the merchant name
3. Use LLM to analyze search results and extract:
   - Real business name
   - Website URL
   - Short description
   - Confidence score
4. Store enrichment data on the transaction

**Example:**
- Raw: "קי אס פי חולון מזרח בע\"מ"
- Enriched: "KSP Electronics" → ksp.co.il → Electronics store chain

**Triggers:**
- Automatic on import (configurable)
- Manual "Enrich" button on a transaction

### 3.4 Bit Transfer Relationships

Bit transfers appear on credit card statements with a payee name in the notes field.

**Detection:**
- Description contains "BIT" or "ביט"
- Notes contain "למי:" or similar payee indicator

**Relationship Rules:**
1. User creates a rule: "שי קמחי" → "Private Teacher"
2. When a new Bit transfer to "שי קמחי" is imported:
   - System suggests applying the rule
   - User can accept or dismiss
3. Optional: Auto-apply for exact amount matches

### 3.5 Projects

**Creating a Project:**
- Name, color, icon
- Optional budget (creates a Goal)

**Assigning Transactions:**
- Single transaction: dropdown on the transaction row
- Bulk: select multiple → "Assign to Project"
- Automatic: via Relationship Rules

**Views:**
- Project detail page with all transactions and spending summary
- Dashboard widget showing project spending

### 3.6 Goals

**Project Budget:**
- Set a target amount for a project
- Progress bar shows spent vs. remaining
- Optional end date

**Monthly Spending Limit:**
- Set a monthly cap (e.g., ₪9,000)
- Dashboard shows remaining budget for the current month
- Alert when approaching or exceeding the limit

### 3.7 Anomaly Detection

**Types of Anomalies:**
- Transaction significantly larger than usual for that merchant
- New merchant with high amount
- Spending spike in a category
- Unusual frequency of transactions

**Implementation:**
- Statistical analysis of historical data
- Configurable thresholds
- Alerts shown in dashboard and optionally via notification

### 3.8 Multi-Card Support

**Views:**
- All cards combined (default)
- Filter by specific card
- Card summary cards on dashboard

**Data Model:**
- Each transaction linked to a card (nullable for bank transfers)
- Cards table with metadata

## 4. User Interface

### 4.1 Dashboard

- Monthly spending summary
- Goals progress
- Recent transactions
- Project spending breakdown
- Anomaly alerts

### 4.2 Transactions List

- Filterable by date, card, project, source
- Search by description
- Bulk actions (assign project, categorize)
- Enrichment status indicator

### 4.3 Project Detail

- Project info and budget
- Transaction list for this project
- Spending over time chart

### 4.4 Import Page

- Drag-and-drop file upload
- Preview of parsed transactions
- Duplicate warnings
- Confirm import

## 5. Data Privacy

- All data stored locally by default
- No external services required for core functionality
- AI enrichment is optional and user-controlled
- MCP server is local-only with read-only access

## 6. Future Considerations

- Investment portfolio integration
- Recurring transaction detection
- Export to CSV/Excel
- Mobile PWA
- Multi-user support (not planned for v1)
