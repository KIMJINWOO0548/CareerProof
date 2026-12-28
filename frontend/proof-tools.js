import { parseJobDescription, requirementLevel } from "./research.js";
import { maskPrivate } from "./proof-privacy.js";
import { generateDraft } from "./proof-draft.js";
import { reviewDraft } from "./proof-review.js";
import { interviewQuestions, evaluateAnswer } from "./proof-interview.js";
import { companyBrief } from "./studio-company.js";

export function runProofTool(name, input) {
  if (name === "generate_draft") return generateDraft(input);
  if (name === "review_draft") return reviewDraft(input);
  if (name === "interview_questions") return interviewQuestions(input);
  if (name === "evaluate_answer") return evaluateAnswer(input);
  if (name === "company_brief") return companyBrief(input);
  if (name === "parse_posting") {
    const parsed = parseJobDescription(maskPrivate(input.text));
    return {
      requirements: parsed.requirements.map(row => ({ text: row.text, level: requirementLevel(row) })),
      questions: parsed.questions.map(row => ({ title: row.title, limit: row.inferredCharLimit ? null : row.limit })),
    };
  }
  throw new Error("지원하지 않는 도구입니다.");
}
