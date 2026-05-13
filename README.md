# Spark Query Builder

A dynamic, visual query builder built with React. This application allows users to construct complex Target Anomaly Rules through an intuitive user interface and instantly generate the equivalent, syntax-highlighted Spark SQL queries—including chaining Common Table Expressions (CTEs).

## 🚀 Features

- **Schema Definition:** Define custom tables, column types, and sample data dynamically.
- **Metrics & Selections:** Pick raw columns or build aggregated metrics (COUNT, SUM, AVG, MAX, MIN) with custom aliases.
- **Rule Conditions:** Add filtering criteria (e.g., `=`, `!=`, `>`, `<`, `IN`, `LIKE`) based on your defined schema.
- **Grouping:** Visually manage SQL `GROUP BY` configurations.
- **Data Pipeline (CTEs):** Chain multiple CTE layers to filter data iteratively based on post-aggregated fields.
- **Real-Time SQL Generation:** Outputs properly formatted and valid Spark SQL as you adjust your configurations.
- **Syntax Highlighting:** Beautifully highlighted SQL output using `react-syntax-highlighter`.

## 🏗 Architecture & Data Flow

The application relies on a unidirectional data flow governed by React state. As the user interacts with the UI, state variables are updated, which triggers the validation and SQL generation cycle.

```mermaid
graph TD
    subgraph UI State Components
        S[Schema Definition]
        W[Time Window]
        M[Metrics & Selections]
        C[Rule Conditions]
        G[Group By Settings]
        CTE[CTE Layers]
    end

    subgraph Core Engine
        V{Validation Logic}
        SQL[Spark SQL Generator]
    end

    subgraph Output
        Syntax[Syntax Highlighter]
        Code[Formatted SQL Output]
    end

    S --> V
    W --> V
    M --> V
    C --> V
    G --> V
    CTE --> V

    V -->|State is Valid| SQL
    V -->|State Invalid| Errors[Display Alert Banner]
    
    SQL --> Syntax
    Syntax --> Code
```

### Data Pipeline (CTE Generation)

A standout feature is the ability to chain Common Table Expressions (CTEs). This allows users to apply secondary filtering on aggregated metrics (e.g., getting the `SUM(call_duration)` in the base query, and filtering where `total_duration > 100` in the next layer).

```mermaid
flowchart LR
    Base[Base Query\nExtract & Aggregate] -->|Creates `base_data`| CTE1[CTE Layer 1\nApply Filters]
    CTE1 -->|Reads `base_data`| CTE2[CTE Layer 2\nFurther Refinement]
    CTE2 -->|Reads `cte_layer_1`| Final[Final SELECT Output]
    
    style Base fill:#1e40af,stroke:#3b82f6,color:#fff
    style CTE1 fill:#065f46,stroke:#10b981,color:#fff
    style CTE2 fill:#065f46,stroke:#10b981,color:#fff
    style Final fill:#5b21b6,stroke:#8b5cf6,color:#fff
```

## 🛠 Tech Stack

- **Framework:** [React 19](https://react.dev/) via [Vite](https://vitejs.dev/)
- **Styling:** [Tailwind CSS v4](https://tailwindcss.com/)
- **Icons:** [Lucide React](https://lucide.dev/)
- **Syntax Highlighting:** [React Syntax Highlighter (Prism)](https://github.com/react-syntax-highlighter/react-syntax-highlighter)

## 📦 Getting Started

### Installation

1. Clone the repository and navigate to the project folder:
   ```bash
   cd spark-query-builder
   ```
2. Install the project dependencies:
   ```bash
   npm install
   ```

### Running Locally

Start the Vite development server with Hot Module Replacement (HMR):
```bash
npm run dev
```
Open [http://localhost:5173](http://localhost:5173) in your browser to view the app.

## 🌐 Deployment to GitHub Pages

The application is pre-configured to be deployed to GitHub Pages.

1. Ensure your local project is initialized as a Git repository and has a remote pointing to GitHub:
   ```bash
   git init
   git remote add origin https://github.com/ErVijayRaghuwanshi/spark-query-builder.git
   ```
2. Deploy the application:
   ```bash
   npm run deploy
   ```

> **Note:** The `vite.config.js` is set to use the base path `/spark-query-builder/`. If your repository name is different, you will need to update the `base` property in `vite.config.js` to match your repository name.
