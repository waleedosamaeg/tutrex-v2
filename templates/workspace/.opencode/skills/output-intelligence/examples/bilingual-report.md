# تقرير فني — مثال (Bilingual Technical Report)

> Status labels: VERIFIED / OBSERVED / INFERRED / UNVERIFIED / FAILED / NOT TESTED.

## Executive Summary

تم الانتهاء من تجهيز مساحة العمل والتحقق من سلامتها. الحالة: OBSERVED.

## Evidence

- OBSERVED: نجحت عملية التهيئة في المجلد المذكور في سجل الأحداث.
- VERIFIED: اجتازت بوابة الأدلة لهذه النتيجة لأن مرجع الأدلة مسجل وتم التحقق منه عبر CLI.

## Commands

شغّل التحقق:

```bash
npm run build
```

## Limitations and Next Steps

- Limitations: لم يتم اختبار الأداء على Linux في هذه الجلسة (NOT TESTED).
- Next steps: راجع الوثائق في `docs/OUTPUT_INTELLIGENCE.md` ثم شغّل `tutrex output validate --file <report.md>`.

## Knowledge Checkpoint

سؤال: ما الدليل الذي يجعل النتيجة الثانية VERIFIED بينما الأولى OBSERVED فقط؟

## References

- TUTREX docs in this repository: `docs/OUTPUT_INTELLIGENCE.md`.
