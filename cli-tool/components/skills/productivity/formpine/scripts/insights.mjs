import { readPublic, prose } from "./project-context.mjs";
export function propose({ file, language = "en", title }) {
  const raw = readPublic(file),
    text = /\.(txt|md)$/i.test(file) ? raw : prose(raw);
  const zh = language === "zh";
  const type = /waitlist|候补|内测/i.test(text)
    ? "waitlist"
    : /event|workshop|活动|报名/i.test(text)
      ? "event-registration"
      : /feedback|survey|反馈|满意度/i.test(text)
        ? "product-feedback"
        : "contact-form";
  const names = {
    "contact-form": ["Contact us", "联系我们"],
    "event-registration": ["Event registration", "活动报名"],
    waitlist: ["Join the waitlist", "加入候补名单"],
    "product-feedback": ["Product feedback", "产品反馈"],
  };
  const fields =
    type === "product-feedback"
      ? [
          {
            type: "rating",
            label: zh ? "整体体验如何？" : "How was your experience?",
            required: true,
          },
        ]
      : [
          {
            type: "email",
            label: zh ? "联系邮箱" : "Contact email",
            required: true,
          },
        ];
  if (type !== "waitlist")
    fields.push({
      type: "textarea",
      label: zh ? "补充说明" : "Additional details",
      required: false,
    });
  return {
    local: true,
    template: type,
    reviewRequired: true,
    draft: { language, title: title || names[type][+zh], embed: true, fields },
  };
}
export function diagnose({ views, starts, completed }) {
  if (
    ![views, starts, completed].every((n) => Number.isSafeInteger(n) && n >= 0)
  )
    throw Error("Supply aggregate view, start and completion counts");
  const coherent = views >= starts && starts >= completed;
  const recommendations = [];
  if (!coherent || views < 20)
    recommendations.push(
      "Check the reporting window and collect more visits before drawing conclusions.",
    );
  else {
    if (views - starts >= starts - completed)
      recommendations.push(
        "Check CTA visibility and the first question on mobile.",
      );
    if (starts > completed)
      recommendations.push(
        "Review required fields, error messages and form length. Test one change at a time.",
      );
  }
  return {
    local: true,
    viewToStart: coherent && views ? starts / views : null,
    startToCompletion: coherent && starts ? completed / starts : null,
    recommendations,
  };
}
