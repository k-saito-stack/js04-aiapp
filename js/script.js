// ★忘れずに！ js/config.js に APIキーを設定する

// APIキーの情報を読み込む
import { GEMINI_API_KEY } from './config.js';
// @google/genai ライブラリを読み込む
import { GoogleGenAI } from 'https://cdn.jsdelivr.net/npm/@google/genai';

// @google/genai ライブラリを初期化
const genAI = new GoogleGenAI({ apiKey: GEMINI_API_KEY });
const TARGET_MORA_COUNTS = [5, 7, 5];
const MAX_GENERATION_ATTEMPTS = 6;
const COUNT_IGNORE_PATTERN =
    /[\s\u3000、。,.!！?？・:：;；'"`‘’“”「」『』()（）［］【】〈〉《》\[\]{}]/g;
const HIRAGANA_PATTERN = /^[ぁ-ゖゝゞー]+$/;
const SMALL_KANA_SET = new Set(['ぁ', 'ぃ', 'ぅ', 'ぇ', 'ぉ', 'ゃ', 'ゅ', 'ょ', 'ゎ', 'ゕ', 'ゖ']);

// メッセージ送信
$('#send').on('click', async function () {
    const userMessage = String($('#user-input').val()).trim(); // ユーザーメッセージを取得
    if (!userMessage) return; // ユーザーメッセージが空の場合は処理を終了

    $('#user-input').val(''); // ユーザーメッセージをクリア

    // ★ Gemini API を実行する関数 callGeminiAPI を呼び出す
    await callGeminiAPI(userMessage);
});

// Gemini API呼び出し関数
async function callGeminiAPI(message) {
    $('#response').text('俳句を詠んでいます...');

    try {
        const haiku = await generateHaikuWithValidation(message);
        $('#response').text(haiku);
    } catch (error) {
        console.error(error);
        $('#response').text(
            '規定音数の俳句を生成できませんでした。時間をおいて再実行してください。'
        );
    }
}

async function generateHaikuWithValidation(userMessage) {
    let feedback = '';

    for (let attempt = 1; attempt <= MAX_GENERATION_ATTEMPTS; attempt += 1) {
        const prompt = buildHaikuPrompt(userMessage, feedback);
        const response = await genAI.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: prompt,
        });
        const payload = parseHaikuPayload(response.text ?? '');
        const validation = validateHaikuPayload(payload, userMessage);

        if (validation.isValid) {
            return payload.haiku.join('\n');
        }

        feedback = buildValidationFeedback(validation, attempt);
    }

    throw new Error('Haiku generation failed validation');
}

function parseHaikuPayload(text) {
    const payload = extractJsonObject(text);
    const haiku = toStringArray(payload.haiku);
    const reading = toStringArray(payload.reading ?? payload.readings ?? payload.yomi ?? payload.kana);
    const moraCounts = toNumberArray(payload.moraCounts ?? payload.counts ?? payload.mora_count);

    return {
        haiku,
        reading,
        moraCounts,
    };
}

function extractJsonObject(text) {
    const cleanedText = String(text)
        .trim()
        .replace(/^```(?:\w+)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();

    try {
        return JSON.parse(cleanedText);
    } catch (_) {
        // fallthrough
    }

    const start = cleanedText.indexOf('{');
    const end = cleanedText.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) {
        return {};
    }

    try {
        return JSON.parse(cleanedText.slice(start, end + 1));
    } catch (_) {
        return {};
    }
}

function toStringArray(value) {
    if (!Array.isArray(value)) return [];
    return value.map((item) => String(item).trim()).filter(Boolean);
}

function toNumberArray(value) {
    if (!Array.isArray(value)) return [];
    return value
        .map((item) => Number(item))
        .filter((item) => Number.isFinite(item))
        .map((item) => Math.trunc(item));
}

function validateHaikuPayload(payload, userMessage) {
    const reasons = [];
    const haiku = payload.haiku ?? [];
    const reading = payload.reading ?? [];
    const aiCounts = payload.moraCounts ?? [];
    const normalizedReadings = reading.map((line) => normalizeReading(line));
    const countedMora = normalizedReadings.map((line) => countMora(line));

    if (haiku.length !== TARGET_MORA_COUNTS.length) {
        reasons.push(`haikuの行数が${haiku.length}行`);
    }

    if (reading.length !== TARGET_MORA_COUNTS.length) {
        reasons.push(`readingの行数が${reading.length}行`);
    }

    if (!haiku.join('\n').includes(userMessage)) {
        reasons.push('入力語が俳句に含まれていない');
    }

    if (normalizedReadings.some((line) => line.length === 0)) {
        reasons.push('readingが空または記号のみ');
    }

    if (normalizedReadings.some((line) => !HIRAGANA_PATTERN.test(line))) {
        reasons.push('readingはひらがなのみで記述する必要がある');
    }

    if (countedMora.length === TARGET_MORA_COUNTS.length) {
        if (!isSameCounts(countedMora, TARGET_MORA_COUNTS)) {
            reasons.push(`readingの検算結果が${countedMora.join('-')}で、5-7-5ではない`);
        }
    } else {
        reasons.push('readingの音数検算ができない');
    }

    if (aiCounts.length !== TARGET_MORA_COUNTS.length) {
        reasons.push('moraCountsの形式が不正');
    } else {
        if (!isSameCounts(aiCounts, TARGET_MORA_COUNTS)) {
            reasons.push(`AI申告のmoraCountsが${aiCounts.join('-')}で、5-7-5ではない`);
        }
        if (countedMora.length === TARGET_MORA_COUNTS.length && !isSameCounts(aiCounts, countedMora)) {
            reasons.push('AI申告のmoraCountsとreading検算値が一致しない');
        }
    }

    return {
        isValid: reasons.length === 0,
        reasons,
        haiku,
        reading,
        aiCounts,
        countedMora,
    };
}

function normalizeReading(line) {
    return katakanaToHiragana(String(line).trim()).replace(COUNT_IGNORE_PATTERN, '');
}

function katakanaToHiragana(text) {
    return String(text).replace(/[\u30A1-\u30F6]/g, (char) =>
        String.fromCharCode(char.charCodeAt(0) - 0x60)
    );
}

function countMora(normalizedReading) {
    let count = 0;
    for (const char of String(normalizedReading)) {
        if (SMALL_KANA_SET.has(char)) continue;
        count += 1;
    }
    return count;
}

function isSameCounts(actual, expected) {
    if (!Array.isArray(actual) || !Array.isArray(expected)) return false;
    if (actual.length !== expected.length) return false;
    for (let i = 0; i < expected.length; i += 1) {
        if (actual[i] !== expected[i]) {
            return false;
        }
    }
    return true;
}

function buildValidationFeedback(validation, attempt) {
    const reasonText = validation.reasons.join(' / ');
    const perLineDetails = TARGET_MORA_COUNTS.map((target, index) => {
        const currentHaiku = validation.haiku[index] ?? '(なし)';
        const currentReading = validation.reading[index] ?? '(なし)';
        const currentCounted = validation.countedMora[index] ?? 0;
        const currentAiCount = validation.aiCounts[index] ?? 'なし';
        return `${index + 1}行目: 句=${currentHaiku} / 読み=${currentReading} / 検算=${currentCounted}/${target} / AI申告=${currentAiCount}`;
    }).join('\n');

    return `
前回のJSONは制約違反です。必ず修正してください。
不合格理由: ${reasonText}
試行回数: ${attempt}
前回の詳細:
${perLineDetails}
`;
}

function buildHaikuPrompt(userMessage, feedback = '') {
    const correction = feedback ? `\n修正指示:\n${feedback}\n` : '';

    return `
あなたは日本語俳句の作家です。
次の入力語を使って俳句を作成してください。

以下のJSONだけを返してください。JSON以外の文字は一切出力しないこと。
{
  "haiku": ["1行目", "2行目", "3行目"],
  "reading": ["1行目のよみ", "2行目のよみ", "3行目のよみ"],
  "moraCounts": [5, 7, 5]
}

絶対制約:
- haikuは3行
- 入力語「${userMessage}」をhaiku内にそのまま必ず1回以上含める
- readingはhaiku各行の読みをひらがなで書く（漢字、空白、記号は使わない）
- moraCountsはreadingの音数カウント結果を入れる
- 音数は5-7-5を厳守
- タイトル、説明、注釈、コードブロックは禁止

ユーザー入力:
${userMessage}
${correction}
`;
}
