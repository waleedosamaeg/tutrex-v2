# محرك ذكاء المخرجات — دليل المستخدم

## ما هو؟

محرك ذكاء المخرجات (Output Intelligence Engine) جزء مدمج في TUTREX يحوّل
كل تنفيذ مهم للوكيل إلى ثلاث نتائج: تقرير مهني واضح، أدلة قابلة
للتحقق، وفرصة للتعلّم. لا يُخفي المحرك الفشل أبدًا ولا يجمّل نتيجة
ناقصة لتبدو ناجحة.

يأتي مع المهارة المدمجة `output-intelligence` تلقائيًا عند تهيئة أي
مشروع جديد عبر `tutrex init`، ويمكن اكتشافها عبر:

```bash
tutrex skills list
tutrex skills search "output intelligence"
```

## أنماط التقارير

يختار الوكيل القالب تلقائيًا حسب طبيعة المهمة، ويمكنك عرضه بالأمر:

```bash
tutrex output templates
tutrex output templates --category recon
```

الأنماط المتاحة: `general` (عام)، `recon` (استطلاع أمني)،
`vulnerability` (تقييم ثغرات)، `development` (تطوير)، `research`
(بحث)، `troubleshooting` (استكشاف الأخطاء وإصلاحها). القوالب
تكيّفية: تُحذف الأقسام غير المنطبقة. مبدأ الإفصاح التدريجي
(Progressive Disclosure) يعني: النتيجة المهمة أولًا، ثم الأدلة،
ثم التفاصيل العميقة.

## تصنيفات الأدلة

كل ادعاء مهم يحمل وسمًا صريحًا:

- `VERIFIED` — تم التحقق منه فعليًا بخطوة تحقق
- `OBSERVED` — لوحظ مباشرة في المخرجات المتاحة
- `INFERRED` — استنتاج منطقي من الأدلة المتاحة
- `UNVERIFIED` — لم يتم التحقق منه بشكل مستقل
- `FAILED` — فشلت العملية بعد محاولتها
- `NOT TESTED` — لم تتم محاولة التحقق
- `NOT APPLICABLE` — لا ينطبق التصنيف

الفرضية (Hypothesis) ليست ثغرة مؤكدة أبدًا. لا تُخترع أرقام تنفيذ
أو تواريخ أو أوامر؛ يُذكر فقط ما هو موجود فعلًا في السجلات.

## أوضاع التعلّم

```bash
tutrex output learn --mode teach-me --task <id>
tutrex output learn --mode quiz-me
tutrex output learn --mode review
```

الأوضاع: `explain` (شرح)، `teach-me` (علّمني)، `quiz-me` (اختبرني)،
`challenge-me` (تحدّني)، `compare` (قارن)، `deep-dive` (تعمّق)،
`review` (مراجعة). المستويات: `beginner` و`intermediate` و`advanced`
و`expert`. كل جلسة تنتهي بـ"سؤال تحقق من الفهم" (knowledge checkpoint).
قراءة الشرح وحدها لا تعني الإتقان: مستويات "تدرّبت" و"أثبتّ الفهم"
تحتاج دليلًا عمليًا منك أنت، لا من الوكيل.

## اللغة واتجاه النص (RTL/LTR)

الافتراضي: شرح بالعربية مع الحفاظ على المصطلحات التقنية الإنجليزية،
مثل أداة `Nmap`، دون ترجمة أسماء الأدوات أو الاختصارات.

- المصطلحات القصيرة: داخل النص بصيغة كود، مثال: استخدم الأداة `Nmap`.
- العبارات الطويلة والجمل الكاملة: في سطر أو فقرة منفصلة.
- الأوامر والمسارات والروابط وأرقام IP: أسطر أو كتل كود منفصلة:

```bash
npm run build
```

```text
src/core/skill-manager.ts
```

لا تُوضع رموز التحكم الاتجاهية (U+2066–U+2069) أبدًا داخل الأوامر أو
الكود أو المسارات أو الروابط أو الأدلة الخام. عند عدم توفر عرض
موثوق ثنائي الاتجاه، يُفضّل الفصل البنيوي (سطر منفصل/كتلة كود) على
الحيل الاتجاهية المعقدة.

## المعرفة الشخصية والمعجم

- المعرفة الشخصية: مواضيع تعلّمتَها مع حالتها
  (`read` ← `explained` ← `practiced` ← `tested` ← `demonstrated`).
- المعجم الذكي: مصطلحات تقنية بشرح بسيط وفني ومثال، مع الحفاظ على
  المصطلح الإنجليزي الأصلي.

```bash
tutrex output config set --persistence on
tutrex output glossary add --term Nmap --definition "أداة لاكتشاف المضيفين والمنافذ" --arabic "أداة فحص المنافذ"
tutrex output knowledge add --topic "HTTP sessions" --status explained
tutrex output knowledge review
tutrex output glossary show Nmap
tutrex output knowledge delete "HTTP sessions"
```

حفظ المعرفة والتعلّم المستمر اختياري (opt-in) وافتراضيًا مغلق؛ عند إغلاقه لا يُحفظ شيء. يمكنك دائمًا عرض السجلات أو حذفها.

## الإعدادات والأوضاع الجاهزة

```bash
tutrex output config
tutrex output config set --preset learn --language ar-en-terms --learning-level beginner
```

الأوضاع الجاهزة: `balanced` (متوازن، الافتراضي)، `concise` (مختصر)،
`deep-dive` (معمّق)، `learn` (تعلّم)، `executive` (تنفيذي)، `raw` (خام).
طلبك الصريح في المحادثة الحالية (مثل "بالإنجليزية وباختصار") يسبق
الإعدادات المحفوظة دائمًا.

## فحص جودة التقرير

```bash
tutrex output validate --file <report.md>
```

يفحص الأسرار غير المحذوفة، والادعاءات المؤكدة دون أدلة، والفشل
المخفي، ورموز الاتجاه داخل الكود. النجاح في هذا الفحص لا يثبت صحة
المحتوى الواقعية؛ الدقة والعمق الفني يبقيان للمراجعة البشرية/الوكيلية
المدعومة بالأدلة.

## مثال عملي

```bash
cd my-project
tutrex output templates --category recon
tutrex output learn --mode quiz-me --task T-12
tutrex output validate --file .tutrex/reports/technical-2026-12-31.md
```

داخل OpenCode يمكنك أيضًا استخدام أمر `/output` بعد تحميل مهارة
`output-intelligence`.
