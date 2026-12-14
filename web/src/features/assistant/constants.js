// "any" stands for "not specified" (the Select component can't use an empty value).
export const ANY = "any";

export const GOALS = ["Skill-building", "Competition / performance", "School production"];

// Attachments: must match the server's limits (server/src/files.js).
export const ATTACH = {
  accept: ".pdf,.docx,.txt,.md,.jpg,.jpeg,.png,.gif,.webp",
  extensions: [".pdf", ".docx", ".txt", ".md", ".jpg", ".jpeg", ".png", ".gif", ".webp"],
  maxFiles: 3,
  maxPdfBytes: 32 * 1024 * 1024, // PDFs: up to 32 MB and 60 pages (pages are checked by the server)
  maxPdfPages: 60,
  maxOtherBytes: 5 * 1024 * 1024, // images, Word, text
};

// Shown under the form as one-click starters (from the requirement doc's sample questions).
export const EXAMPLE_QUESTIONS = [
  "I need a quick activity based drama session plan focusing on facial expression.",
  "I have to teach voice modulation. What shall I start with?",
  "I want a script on climate change for grade 3 with animal characters.",
  "What do I do to integrate fractions with my puppetry lesson?",
];
