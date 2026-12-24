# Harness Guide working instructions

This repository is the companion code and written lessons for the Harness Guide. Follow the global AGENTS.md alongside these project-specific instructions.

## Teach from first principles

- Follow the working outline when available. Build one harness incrementally, starting with a single model API call. Add each feature in the lesson that motivates it. Keep the opening lessons general. Introduce Cedar & Loom, the fictional clothing company, when we need a concrete product problem.
- Make the user’s or developer’s question or goal clear in the opening. A short statement of the underlying principle can come first when it leads naturally to the question. Let the question determine the lesson’s scope, examples and code.
- Make each lesson readable on its own. Refer to an earlier lesson or ask readers to run an older harness only when the comparison is essential. Usually they can try the new behavior directly in the current CLI.
- Let one question lead to the next when the reader needs to make a decision. If we save Message B as soon as it arrives, where should we save it? If we put it in conversation history, when will the model see it? Let the reader see the problem before naming the solution.
- When a choice affects the outcome, distinguish what the problem requires from what we choose. A model can generate the contents of a file. Something has to write them to disk. When two messages arrive, we have options. Explain why we chose to finish Message A first and what would change if we let Message B steer the current run.
- One familiar example is usually enough. Follow it through to the exercise. Name an existing agent only when it helps the reader picture the behavior.
- Explain the whole mechanism in plain language before showing code. For example, the model requests a tool, the harness runs it, and the harness sends the result back to the model. Then show the parts of that exchange the reader can recognize in code.
- Introduce one idea at a time. Once the reader has seen two model calls for one user message, introduce the term *run*. Cover one main problem and at most two gotchas. Keep a follow-up question in the same lesson when it arises directly from the first solution.
- When a failure explains a design decision, show it. If it’s hard to reproduce, use a small, controlled experiment and say what you simulated. Why not delete Message B from the queue as soon as we grab it? Suppose we crash right then. On restart, how would we know we still owe the user a reply? Follow the failure far enough to explain why we keep the row and mark it *running*.
- Keep the lesson focused on the current problem. Add a forward reference only when Chris has explicitly specified where the topic will be covered. Preserve forward references from his own draft.

## Before writing a lesson

Start with Chris’s original lesson prompt and apply his latest edits. If he points to the prompt notes, run `git rev-parse --git-path info/lesson-prompts.md` to locate the private index if it exists. Use only the requested lesson and keep private links and working notes out of published files.

Use these questions for planning. Ask “Could we do this more simply?” as you work through the example. Use only the questions the reader needs. A simple change can go straight from the desired behavior to how it works and a short exercise.

1. What does the user or developer want to accomplish?
2. Where does the current harness fall short?
3. What’s the simplest change that could work?
4. Which engineering concept does the example now motivate?
5. What can the reader try to see that it worked?
6. What would a reasonable programmer try first, and why might that solution fall short?

For sequencing, ask “Which assumption might break down?” Use the answer to plan a subsequent lesson. Keep tentative plans out of the lesson text.

## Turn the author's notes into a finished lesson

- Keep the first draft short. Follow the original prompt’s wording, questions, order and level of detail. Expand a point when Chris asks or when the reader needs it to understand a harness decision or try the example. When he cuts an explanation or simplifies a name, carry that edit through the lesson and leave the cut material out of subsequent revisions.
- Distinguish editorial structure from authorial wording. Give main topics descriptive Markdown headings, turn explanatory fragments into complete prose paragraphs, and use standalone code blocks for examples. Add only the grammar, punctuation, or connective words needed to make the original thoughts readable.
- Apply this throughout every section, including the material beneath headings. Use lists only for genuine lists of items. Consolidate nested question-and-answer notes into prose while retaining the author's questions when they serve a teaching purpose.
- Omit crossed-out text, editorial placeholders, and drafting artifacts. Preserve substantive open design decisions. Keep corrections local and make them clear to Chris.
- Match the depth to the original lesson plan. A background concept may need only a sentence. In Lesson 7, it’s enough to say that the model can already produce the behavior and that our input elicits it. Show how the harness prepends the system prompt. Skip the detour through conversation history and alternative ways to send the same instructions.
- Assume the reader can handle routine programming or ask a coding agent to do it. In Lesson 8, explain why we keep a copy of the photo and when the model sees it again. Show the two parts of the message. One sentence in parentheses is enough for Base64. Leave the resizing algorithm in the code.
- Use plain prose or short lists. Do not use Markdown tables or bold text. Write `id` and `ids` in lowercase in prose. Keep the exact spelling of identifiers in code.
- Use one Markdown document per lesson. Keep links local to the guide and its repository. Link to the corresponding implementation using a relative path. Omit links to external websites and sources. When introducing a function as a code handle, show the lines readers should recognize. A sentence can explain a routine change to a familiar function.
- End with a small exercise in the interface the reader already uses. Ask what they can observe or compare. Keep database setup, resets and code edits out of the exercise unless they are the point of the lesson.
- Read the lesson once with every code block skipped. Can the reader explain the problem, why the change works, who does what and how to see the result? If a step is missing, add it to the prose. Compare the draft with the original prompt side by side. For each addition, ask what the reader would miss if we cut it. Remove tangents, recaps and unrequested implementation detail. Preserve the author’s meaning and phrasing and remove outline fragments and placeholders.

## Keep implementation and examples small

- Write the bare minimum runnable code necessary for the lesson. Use straightforward functions and direct API calls. Build this harness from scratch without an AI orchestration SDK or agent framework.
- Keep implementation complexity proportional to the current teaching problem. Defer productionization and abstractions until a lesson motivates them.
- Show the code that explains a new idea or helps the reader locate where something happens. A single new line may be enough. Show a before-and-after comparison when it makes the change easier to understand. In Lesson 4, show how the single loop in `main()` becomes two loops. A sentence is enough to explain why we can reuse `run()`. Leave routine parsing and validation in the implementation.
- Show the data when it makes the behavior easier to see. Use concrete values and carry the same ids through the example. For a tool, show the request and its result. For a queue, show the rows before and after we grab Message B, then show exactly what goes to the model. Preserve earlier behavior, including the tool exchange in conversation history.
- Keep one clear name for each concept across prose, code and logs. Explain provider-specific names where they appear. Add an alias only when it clarifies a real distinction. For example, keep the Responses API’s `call_id` for a tool request and its result. Give each run its own `run_id`, separate from the user message id.
- Omit incidental setup and plumbing from the lesson text, such as CLI initialization and SQLite table-creation SQL. Explain the meaningful decision (for example, saving incoming messages immediately) and let the implementation handle the mechanics.
- Omit optional provider parameters and explanations that do not advance the lesson, such as the Responses API's storage option in Lesson 1. Essential operational or privacy settings may remain in the implementation. Label intentionally simplified examples as such.
- Keep the code appropriate to each lesson. Lesson 1 sends a single string through `prepareSingleModelCall` and keeps no history. In Lesson 2, the main loop saves user and assistant messages with explicit roles in SQLite and passes ordered `Message[]` history to `prepareSingleModelCall`. The gateway handles input and output.
- Read the excerpts together in execution order. Check that names are introduced before use, ids match across requests and results, and examples still work after simplification. Verify that the runnable example demonstrates the lesson’s intended behavior. Keep tests, diagnostics, and failure handling proportionate to the lesson.

## Collaboration

- When Chris is exploring an idea or asking a design question, discuss the current problem and the smallest useful next step before treating a proposal as settled.
- Carry agreed teaching corrections forward into later lessons. Distinguish a lesson-writing preference from a tentative implementation idea.
