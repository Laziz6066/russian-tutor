import { describe, expect, test } from "vitest";
import * as texts from "../scripts/measure/texts.js";

// The console texts are the owner's and are fixed word for word. These tests
// keep them from drifting; the table and the lines of a variant are covered in
// tests/measure-report.test.js.

describe("console texts: fixed lines", () => {
  test.each([
    ["BANNER_LOCAL", "Замер Ustoz. Режим: локальный. Код Worker работает на этом компьютере, запросы идут в Anthropic с вашим ключом."],
    ["BANNER_REHEARSAL", "Репетиция замера. Сеть не используется, ключ не нужен: вместо Anthropic отвечает заготовка. Цифры ниже ненастоящие."],
    ["PROMPT_API_KEY", "Ключ Anthropic (ввод скрыт; вставьте ключ и нажмите Enter): "],
    ["PROMPT_ACCESS_CODE", "Код доступа ученицы (ввод скрыт; вставьте код и нажмите Enter): "],
    ["PROMPT_REHEARSAL", "Проверка скрытого ввода: наберите любое слово и нажмите Enter (на экране оно не появится): "],
    ["SECRET_EMPTY", "Пустое значение. Замер остановлен."],
    ["NOT_A_TERMINAL", "Скрытый ввод работает только в окне терминала. Запустите команду в PowerShell, без перенаправления ввода."],
    ["PASTE_HINT", "Ctrl+V здесь не сработал. Вставьте правой кнопкой мыши или сочетанием Ctrl+Shift+V."],
    ["CANCELLED", "Отменено."],
    ["PROBES_HEADER", "Проверки без расхода лимита:"],
    ["NOT_A_WORKER", "Адрес не отвечает как Worker репетитора. Замер остановлен."],
    ["NO_SECRETS_IN_REPORT", "Секретов в отчёте нет: только статусы, счётчики, время и тексты ответов."],
    ["CLOUDFLARE_BLOCK", "    Cloudflare отклонил запрос до Worker (проверка браузера, ошибка 1010)."],
    ["KEY_BAD_CHARACTERS", "В ключе есть пробел или знак не из латиницы, а ключ Anthropic состоит из латинских букв, цифр, «-» и «_». Замер остановлен."],
  ])("%s", (name, text) => {
    expect(texts[name]).toBe(text);
  });
});

describe("console texts: lines with values", () => {
  test("the banner of a deployed Worker", () => {
    expect(texts.bannerWorker("https://tutor.example.workers.dev")).toBe("Замер Ustoz. Режим: развёрнутый Worker https://tutor.example.workers.dev.");
  });

  test("the number of requests", () => {
    expect(texts.requestsNotice(22, 66)).toBe("Запросов к модели: 22. При сбоях возможны повторы, не больше 66.");
  });

  test("the learner's quota in worker mode, with the daily limit given", () => {
    expect(texts.quotaNotice("150")).toBe("Каждый запрос через Worker расходует одно из 150 сообщений ученицы на сегодня (день по Ташкенту).");
  });

  test("a hidden value too short to be hidden safely in the output", () => {
    expect(texts.secretTooShort(12)).toBe("Значение короче 12 символов: такое нельзя надёжно скрыть в выводе и в отчёте. Замер остановлен.");
  });

  test("the progress line of an attempt", () => {
    expect(texts.progressLine({ kind: "scene-open", index: 1, attempt: 1, ok: true, totalMs: 6000 })).toBe("  сцена: начало: ответ за 6.0 с");
    expect(texts.progressLine({ kind: "ask", index: 10, attempt: 2, ok: false, code: "upstream", totalMs: 800 })).toBe("  вопрос 1, попытка 2: нет ответа (upstream) за 0.8 с");
  });

  test("the receipt of a hidden value gives its length only", () => {
    expect(texts.secretAccepted(108)).toBe("Принято, длина: 108. Значение нигде не печатается и не сохраняется.");
  });

  test("the four probes", () => {
    expect(texts.probeLine({ name: "health", ok: true, status: 200 })).toBe("  /health: ок (HTTP 200)");
    expect(texts.probeLine({ name: "preflight-site", ok: true, status: 204 })).toBe("  preflight с адреса сайта: ок (HTTP 204)");
    expect(texts.probeLine({ name: "preflight-foreign", ok: false, status: 204 })).toBe("  preflight с чужого адреса: не прошла (HTTP 204)");
    expect(texts.probeLine({ name: "wrong-code", ok: false, status: 500 })).toBe("  неверный код: не прошла (HTTP 500)");
    expect(Object.keys(texts.PROBE_LABELS)).toEqual(["health", "preflight-site", "preflight-foreign", "wrong-code"]);
  });

  test("a probe that got no answer has a dash for its status", () => {
    expect(texts.probeLine({ name: "health", ok: false, status: null })).toBe("  /health: не прошла (HTTP —)");
  });

  test("the path of the report", () => {
    expect(texts.reportLine("C:\\work\\docs\\measurements\\tutor-20261225-090507-local.json")).toBe(
      "Отчёт: C:\\work\\docs\\measurements\\tutor-20261225-090507-local.json",
    );
  });

  test("the totals line", () => {
    expect(texts.totalsLine({ requests: 22, failed: 1, cut: 2, thinking: 11, cached: 19 })).toBe(
      "Итого: запросов 22, без ответа 1, обрезано лимитом 2, с размышлением 11, чтение из кэша в 19 из 22.",
    );
  });

  test("an unknown variant is named, with the names that exist", () => {
    expect(texts.unknownVariant("fast", ["as-is", "no-thinking"])).toBe("Неизвестный вариант «fast». Есть: as-is, no-thinking.");
    expect(texts.emptyVariantName(["as-is", "no-thinking"])).toBe("Пустое имя варианта. Есть: as-is, no-thinking.");
  });
});

describe("console texts: small pieces of the table", () => {
  test("turn names", () => {
    expect(texts.turnName({ kind: "scene-open", index: 1, attempt: 1 })).toBe("сцена: начало");
    expect(texts.turnName({ kind: "scene-reply", index: 5, attempt: 1 })).toBe("сцена: ответ 4");
    expect(texts.turnName({ kind: "scene-last", index: 9, attempt: 1 })).toBe("сцена: ответ 8, итог");
    expect(texts.turnName({ kind: "ask", index: 11, attempt: 1 })).toBe("вопрос 2");
    expect(texts.turnName({ kind: "ask", index: 10, attempt: 3 })).toBe("вопрос 1, попытка 3");
    expect(texts.turnName({ kind: "scene-open", index: 1 })).toBe("сцена: начало");
  });

  test("a kind nobody knows is shown as it is", () => {
    expect(texts.turnName({ kind: "probe", index: 1, attempt: 1 })).toBe("probe");
  });

  test("the words for the format problems", () => {
    expect(texts.FORMAT_LABELS).toEqual({
      empty: "пустой ответ",
      preamble: "текст до RU:",
      no_uz: "нет UZ",
      no_fix: "нет FIX",
      no_summary: "нет SUMMARY",
      extra_summary: "лишний SUMMARY",
      markdown: "есть Markdown",
    });
    expect(texts.formatCell({ ok: true, problems: [] })).toBe("ок");
    expect(texts.formatCell({ ok: false, problems: ["no_uz", "markdown"] })).toBe("нет UZ, есть Markdown");
    expect(texts.formatCell({ ok: false, problems: ["something_new"] })).toBe("something_new");
    expect(texts.formatCell(null)).toBe("—");
  });

  test("seconds with one decimal, a dash when unknown", () => {
    expect(texts.seconds(4100)).toBe("4.1 с");
    expect(texts.seconds(0)).toBe("0.0 с");
    expect(texts.seconds(119949)).toBe("119.9 с");
    expect(texts.seconds(null)).toBe("—");
    expect(texts.seconds(undefined)).toBe("—");
  });

  test("an upstream that never answered has a dash for its status", () => {
    expect(texts.noReplyLine({ code: "upstream", status: 502, upstream: { status: null, type: "fetch_failed", message: "fetch failed" } })).toBe(
      "    нет ответа: upstream, HTTP 502; Anthropic: — fetch_failed: fetch failed",
    );
  });
});

describe("console texts: the command line", () => {
  test("the usage text lists the three commands with what each costs, the options, the variants with their labels and the report folder", () => {
    const usage = texts.usageText([
      { name: "as-is", label: "как сейчас" },
      { name: "no-thinking", label: "без размышления" },
    ]);
    const lines = usage.split("\n");
    expect(lines[0]).toBe("Использование:");
    expect(usage).toContain("node scripts/measure-tutor.js --worker <адрес>");
    expect(usage).toContain("node scripts/measure-tutor.js --rehearsal");
    for (const option of ["--level N", "--variants a,b", "--help"]) expect(usage).toContain(option);
    expect(lines).toContain("  as-is          как сейчас");
    expect(lines).toContain("  no-thinking    без размышления");
    expect(usage).toMatch(/вашим ключом.*платн/);
    expect(usage).toMatch(/сообщени.* ученицы/);
    expect(usage).toContain("docs/measurements/");
  });

  test("usage errors name what is wrong in one line", () => {
    const lines = [
      texts.unknownOption("--fast"),
      texts.missingValue("--level"),
      texts.repeatedOption("--level"),
      texts.badLevel("11"),
      texts.extraArgument("now"),
      texts.WORKER_AND_REHEARSAL,
      texts.VARIANTS_WITH_WORKER,
    ];
    expect(lines).toEqual([
      "Неизвестный параметр «--fast».",
      "После --level нужно значение.",
      "Параметр --level указан дважды.",
      "Уровень сцены — целое число от 2 до 10, а не «11».",
      "Лишний аргумент «now».",
      "--worker и --rehearsal вместе не указываются.",
      "--variants работает только в локальном режиме, без --worker.",
    ]);
    expect(lines.every((line) => !line.includes("\n"))).toBe(true);
  });

  test("the address problems do not repeat the address", () => {
    const problems = [texts.ADDRESS_NOT_URL, texts.ADDRESS_NOT_HTTPS, texts.ADDRESS_NOT_WORKERS_DEV, texts.ADDRESS_HAS_CREDENTIALS, texts.ADDRESS_HAS_EXTRA];
    expect(new Set(problems).size).toBe(5);
    for (const problem of problems) expect(problem).toMatch(/^(Адрес|В адресе) Worker/);
  });

  test("a failure of the run or of the report file", () => {
    expect(texts.reportFailed("EACCES")).toBe("Отчёт не записан: EACCES");
    expect(texts.runFailed("boom")).toBe("Замер прерван из-за ошибки: boom");
  });
});
