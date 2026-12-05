// ../../node_modules/.pnpm/jsonrepair@3.15.0/node_modules/jsonrepair/lib/esm/utils/JSONRepairError.js
var JSONRepairError = class extends Error {
  constructor(message, position) {
    super(`${message} at position ${position}`);
    this.position = position;
  }
};

// ../../node_modules/.pnpm/jsonrepair@3.15.0/node_modules/jsonrepair/lib/esm/utils/stringUtils.js
var codeSpace = 32;
var codeNewline = 10;
var codeTab = 9;
var codeReturn = 13;
var codeNonBreakingSpace = 160;
var codeMongolianVowelSeparator = 6158;
var codeEnQuad = 8192;
var codeZeroWidthSpace = 8203;
var codeNarrowNoBreakSpace = 8239;
var codeMediumMathematicalSpace = 8287;
var codeIdeographicSpace = 12288;
var codeZeroWidthNoBreakSpace = 65279;
function isHex(char) {
  return /^[0-9A-Fa-f]$/.test(char);
}
function isDigit(char) {
  return char >= "0" && char <= "9";
}
function isValidStringCharacter(char) {
  return char >= " ";
}
function isDelimiter(char) {
  return ",:[]/{}()\n+".includes(char);
}
function isFunctionNameCharStart(char) {
  return char >= "a" && char <= "z" || char >= "A" && char <= "Z" || char === "_" || char === "$";
}
function isFunctionNameChar(char) {
  return char >= "a" && char <= "z" || char >= "A" && char <= "Z" || char === "_" || char === "$" || char >= "0" && char <= "9";
}
var regexUrlStart = /^(http|https|ftp|mailto|file|data|irc):\/\/$/;
var regexUrlChar = /^[A-Za-z0-9-._~:/?#@!$&'()*+;=]$/;
function isUnquotedStringDelimiter(char) {
  return ",[]/{}\n+".includes(char);
}
function isStartOfValue(char) {
  return isQuote(char) || regexStartOfValue.test(char);
}
var regexStartOfValue = /^[[{\w-]$/;
function isControlCharacter(char) {
  return char === "\n" || char === "\r" || char === "	" || char === "\b" || char === "\f";
}
function isWhitespace(text, index) {
  const code = text.charCodeAt(index);
  return code === codeSpace || code === codeNewline || code === codeTab || code === codeReturn;
}
function isWhitespaceExceptNewline(text, index) {
  const code = text.charCodeAt(index);
  return code === codeSpace || code === codeTab || code === codeReturn;
}
function isSpecialWhitespace(text, index) {
  const code = text.charCodeAt(index);
  return code === codeNonBreakingSpace || code === codeMongolianVowelSeparator || code >= codeEnQuad && code <= codeZeroWidthSpace || code === codeNarrowNoBreakSpace || code === codeMediumMathematicalSpace || code === codeIdeographicSpace || code === codeZeroWidthNoBreakSpace;
}
function isQuote(char) {
  return isDoubleQuoteLike(char) || isSingleQuoteLike(char);
}
function isDoubleQuoteLike(char) {
  return char === '"' || char === "\u201C" || char === "\u201D";
}
function isDoubleQuote(char) {
  return char === '"';
}
function isSingleQuoteLike(char) {
  return char === "'" || char === "\u2018" || char === "\u2019" || char === "`" || char === "\xB4";
}
function isSingleQuote(char) {
  return char === "'";
}
function stripLastOccurrence(text, textToStrip) {
  let stripRemainingText = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : false;
  const index = text.lastIndexOf(textToStrip);
  return index !== -1 ? text.substring(0, index) + (stripRemainingText ? "" : text.substring(index + 1)) : text;
}
function insertBeforeLastWhitespace(text, textToInsert) {
  let index = text.length;
  if (!isWhitespace(text, index - 1)) {
    return text + textToInsert;
  }
  while (isWhitespace(text, index - 1)) {
    index--;
  }
  return text.substring(0, index) + textToInsert + text.substring(index);
}
function removeAtIndex(text, start, count) {
  return text.substring(0, start) + text.substring(start + count);
}
function endsWithCommaOrNewline(text) {
  return /[,\n][ \t\r]*$/.test(text);
}
var namedHtmlEntities = {
  "&quot;": '"',
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&apos;": "'"
};
var maxHtmlEntityLength = 12;
function matchHtmlEntity(fragment) {
  if (fragment.charAt(0) !== "&") {
    return null;
  }
  const semicolon = fragment.indexOf(";");
  if (semicolon === -1) {
    return null;
  }
  const entity = fragment.substring(0, semicolon + 1);
  const named = namedHtmlEntities[entity];
  if (named !== void 0) {
    return {
      char: named,
      length: entity.length
    };
  }
  if (fragment.charAt(1) === "#") {
    const body = fragment.substring(2, semicolon);
    const hex = body.charAt(0) === "x" || body.charAt(0) === "X";
    const digits = hex ? body.substring(1) : body;
    if (digits.length > 0) {
      const code = Number.parseInt(digits, hex ? 16 : 10);
      if (!Number.isNaN(code) && code >= 0 && code <= 1114111) {
        return {
          char: String.fromCodePoint(code),
          length: entity.length
        };
      }
    }
  }
  return null;
}
function isDoubleQuoteEntity(match) {
  return match !== null && match.char === '"';
}
function isSingleQuoteEntity(match) {
  return match !== null && match.char === "'";
}
function countOccurrences(text, char) {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charAt(i) === char) {
      count++;
    }
  }
  return count;
}
function isInsideUnclosedBracket(text, closeChar) {
  switch (closeChar) {
    case ")":
      return countOccurrences(text, "(") > countOccurrences(text, ")");
    case "]":
      return countOccurrences(text, "[") > countOccurrences(text, "]");
    case "}":
      return countOccurrences(text, "{") > countOccurrences(text, "}");
    default:
      return false;
  }
}

// ../../node_modules/.pnpm/jsonrepair@3.15.0/node_modules/jsonrepair/lib/esm/regular/jsonrepair.js
var controlCharacters = {
  "\b": "\\b",
  "\f": "\\f",
  "\n": "\\n",
  "\r": "\\r",
  "	": "\\t"
};
var escapeCharacters = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "	"
  // note that \u is handled separately in parseString()
};
function jsonrepair(text) {
  let i = 0;
  let output = "";
  parseMarkdownCodeBlock(["```", "[```", "{```"]);
  const processed = parseValue();
  if (!processed) {
    throwUnexpectedEnd();
  }
  parseMarkdownCodeBlock(["```", "```]", "```}"]);
  const processedComma = parseCharacter(",");
  if (processedComma) {
    parseWhitespaceAndSkipComments();
  }
  if (isStartOfValue(text[i]) && endsWithCommaOrNewline(output)) {
    if (!processedComma) {
      output = insertBeforeLastWhitespace(output, ",");
    }
    parseNewlineDelimitedJSON();
  } else if (processedComma) {
    output = stripLastOccurrence(output, ",");
  }
  while (text[i] === "}" || text[i] === "]") {
    i++;
    parseWhitespaceAndSkipComments();
  }
  if (i >= text.length) {
    return output;
  }
  throwUnexpectedCharacter();
  function parseValue() {
    parseWhitespaceAndSkipComments();
    const processed2 = parseObject() || parseArray() || parseString() || parseNumber() || parseKeywords() || parseUnquotedString(false) || parseRegex();
    parseWhitespaceAndSkipComments();
    return processed2;
  }
  function parseWhitespaceAndSkipComments() {
    let skipNewline = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : true;
    const start = i;
    let changed = parseWhitespace(skipNewline);
    do {
      changed = parseComment();
      if (changed) {
        changed = parseWhitespace(skipNewline);
      }
    } while (changed);
    return i > start;
  }
  function parseWhitespace(skipNewline) {
    const _isWhiteSpace = skipNewline ? isWhitespace : isWhitespaceExceptNewline;
    let whitespace = "";
    while (true) {
      if (_isWhiteSpace(text, i)) {
        whitespace += text[i];
        i++;
      } else if (isSpecialWhitespace(text, i)) {
        whitespace += " ";
        i++;
      } else {
        break;
      }
    }
    if (whitespace.length > 0) {
      output += whitespace;
      return true;
    }
    return false;
  }
  function parseComment() {
    if (text[i] === "/" && text[i + 1] === "*") {
      while (i < text.length && !atEndOfBlockComment(text, i)) {
        i++;
      }
      i += 2;
      return true;
    }
    if (text[i] === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") {
        i++;
      }
      return true;
    }
    return false;
  }
  function parseMarkdownCodeBlock(blocks) {
    if (skipMarkdownCodeBlock(blocks)) {
      if (isFunctionNameCharStart(text[i])) {
        while (i < text.length && isFunctionNameChar(text[i])) {
          i++;
        }
      }
      parseWhitespaceAndSkipComments();
      return true;
    }
    return false;
  }
  function skipMarkdownCodeBlock(blocks) {
    parseWhitespace(true);
    for (const block of blocks) {
      const end = i + block.length;
      if (text.slice(i, end) === block) {
        i = end;
        return true;
      }
    }
    return false;
  }
  function parseCharacter(char) {
    if (text[i] === char) {
      output += text[i];
      i++;
      return true;
    }
    return false;
  }
  function skipCharacter(char) {
    if (text[i] === char) {
      i++;
      return true;
    }
    return false;
  }
  function skipEscapeCharacter() {
    return skipCharacter("\\");
  }
  function skipEllipsis() {
    parseWhitespaceAndSkipComments();
    if (text[i] === "." && text[i + 1] === "." && text[i + 2] === ".") {
      i += 3;
      parseWhitespaceAndSkipComments();
      skipCharacter(",");
      return true;
    }
    return false;
  }
  function parseObject() {
    if (text[i] === "{") {
      output += "{";
      i++;
      parseWhitespaceAndSkipComments();
      if (skipCharacter(",")) {
        parseWhitespaceAndSkipComments();
      }
      let initial = true;
      while (i < text.length && text[i] !== "}") {
        let processedComma2;
        if (!initial) {
          processedComma2 = parseCharacter(",");
          if (!processedComma2) {
            output = insertBeforeLastWhitespace(output, ",");
          }
          parseWhitespaceAndSkipComments();
        } else {
          processedComma2 = true;
        }
        skipEllipsis();
        const processedKey = parseString() || parseUnquotedString(true);
        if (!processedKey) {
          if (text[i] === "}" || text[i] === "{" || text[i] === "]" || text[i] === "[" || text[i] === void 0) {
            if (!initial) {
              output = stripLastOccurrence(output, ",");
            }
          } else {
            throwObjectKeyExpected();
          }
          break;
        }
        parseWhitespaceAndSkipComments();
        const processedColon = parseCharacter(":");
        const truncatedText = i >= text.length;
        if (!processedColon) {
          if (isStartOfValue(text[i]) || truncatedText) {
            output = insertBeforeLastWhitespace(output, ":");
          } else {
            throwColonExpected();
          }
        }
        const processedValue = parseValue();
        if (!processedValue) {
          if (processedColon || truncatedText) {
            output += "null";
          } else {
            throwColonExpected();
          }
        }
        initial = false;
      }
      if (text[i] === "}") {
        output += "}";
        i++;
      } else {
        output = insertBeforeLastWhitespace(output, "}");
      }
      return true;
    }
    return false;
  }
  function parseArray() {
    if (text[i] === "[") {
      output += "[";
      i++;
      parseWhitespaceAndSkipComments();
      if (skipCharacter(",")) {
        parseWhitespaceAndSkipComments();
      }
      let initial = true;
      while (i < text.length && text[i] !== "]") {
        if (!initial) {
          const processedComma2 = parseCharacter(",");
          if (!processedComma2) {
            output = insertBeforeLastWhitespace(output, ",");
          }
        }
        skipEllipsis();
        const processedValue = parseValue();
        if (!processedValue) {
          if (!initial) {
            output = stripLastOccurrence(output, ",");
          }
          break;
        }
        initial = false;
      }
      if (text[i] === "]") {
        output += "]";
        i++;
      } else {
        output = insertBeforeLastWhitespace(output, "]");
      }
      return true;
    }
    return false;
  }
  function parseNewlineDelimitedJSON() {
    let initial = true;
    let processedValue = true;
    while (processedValue) {
      if (!initial) {
        const processedComma2 = parseCharacter(",");
        if (!processedComma2) {
          output = insertBeforeLastWhitespace(output, ",");
        }
      } else {
        initial = false;
      }
      processedValue = parseValue();
    }
    if (!processedValue) {
      output = stripLastOccurrence(output, ",");
    }
    output = `[
${output}
]`;
  }
  function parseString() {
    let stopAtDelimiter = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : false;
    let stopAtIndex = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : -1;
    const skipEscapeChars = text[i] === "\\";
    if (skipEscapeChars) {
      i++;
      if (!isQuote(text[i])) {
        throwUnexpectedCharacter();
      }
    }
    const openEntity = text[i] === "&" ? matchHtmlEntity(text.slice(i, i + maxHtmlEntityLength)) : null;
    const openedByEntity = isDoubleQuoteEntity(openEntity) || isSingleQuoteEntity(openEntity);
    if (isQuote(text[i]) || openedByEntity) {
      const isEndQuote = isDoubleQuote(text[i]) ? isDoubleQuote : isSingleQuote(text[i]) ? isSingleQuote : isSingleQuoteLike(text[i]) ? isSingleQuoteLike : isDoubleQuoteLike;
      const iBefore = i;
      const oBefore = output.length;
      let str = '"';
      i += openedByEntity && openEntity ? openEntity.length : 1;
      while (true) {
        if (i >= text.length) {
          const iPrev = prevNonWhitespaceIndex(i - 1);
          if (!stopAtDelimiter && isDelimiter(text.charAt(iPrev))) {
            i = iBefore;
            output = output.substring(0, oBefore);
            return parseString(true);
          }
          str = insertBeforeLastWhitespace(str, '"');
          output += str;
          return true;
        }
        if (i === stopAtIndex) {
          str = insertBeforeLastWhitespace(str, '"');
          output += str;
          return true;
        }
        const entity = openedByEntity && text[i] === "&" ? matchHtmlEntity(text.slice(i, i + maxHtmlEntityLength)) : null;
        const isEnd = entity && openEntity ? entity.char === openEntity.char : isEndQuote(text[i]);
        if (isEnd) {
          const iQuote = i;
          const oQuote = str.length;
          str += '"';
          i += entity ? entity.length : 1;
          output += str;
          parseWhitespaceAndSkipComments(false);
          if (stopAtDelimiter || i >= text.length || isDelimiter(text[i]) && // only count the brackets inside the string when actually needed,
          // i.e. when the quote is directly followed by a closing bracket
          !isInsideUnclosedBracket(str, text[i]) || isQuote(text[i]) && !nextQuoteIsEndQuote(i) || isDigit(text[i])) {
            parseConcatenatedString();
            return true;
          }
          if (text[i] === "\\") {
            throwUnexpectedCharacter();
          }
          const iPrevChar = prevNonWhitespaceIndex(iQuote - 1);
          const prevChar = text.charAt(iPrevChar);
          if (prevChar === ",") {
            i = iBefore;
            output = output.substring(0, oBefore);
            return parseString(false, iPrevChar);
          }
          if (isDelimiter(prevChar)) {
            i = iBefore;
            output = output.substring(0, oBefore);
            return parseString(true);
          }
          output = output.substring(0, oBefore);
          i = iQuote + (entity ? entity.length : 1);
          str = `${str.substring(0, oQuote)}\\${str.substring(oQuote)}`;
        } else if (stopAtDelimiter && isUnquotedStringDelimiter(text[i])) {
          if (text[i - 1] === ":" && regexUrlStart.test(text.substring(iBefore + 1, i + 2))) {
            while (i < text.length && regexUrlChar.test(text[i])) {
              str += text[i];
              i++;
            }
          }
          str = insertBeforeLastWhitespace(str, '"');
          output += str;
          parseConcatenatedString();
          return true;
        } else if (entity) {
          const char = entity.char;
          if (char === '"') {
            str += '\\"';
          } else if (isControlCharacter(char)) {
            str += controlCharacters[char];
          } else {
            str += char;
          }
          i += entity.length;
        } else if (text[i] === "\\") {
          const char = text.charAt(i + 1);
          const escapeChar = escapeCharacters[char];
          if (escapeChar !== void 0) {
            str += text.slice(i, i + 2);
            i += 2;
          } else if (char === "u") {
            let j = 2;
            while (j < 6 && isHex(text[i + j])) {
              j++;
            }
            if (j === 6) {
              str += text.slice(i, i + 6);
              i += 6;
            } else if (i + j >= text.length) {
              i = text.length;
            } else {
              throwInvalidUnicodeCharacter();
            }
          } else if (char === "\n") {
            str += "\\n";
            i += 2;
          } else {
            str += char;
            i += 2;
          }
        } else {
          const char = text.charAt(i);
          if (char === '"' && text[i - 1] !== "\\") {
            str += `\\${char}`;
            i++;
          } else if (isControlCharacter(char)) {
            str += controlCharacters[char];
            i++;
          } else {
            if (!isValidStringCharacter(char)) {
              throwInvalidCharacter(char);
            }
            str += char;
            i++;
          }
        }
        if (skipEscapeChars) {
          skipEscapeCharacter();
        }
      }
    }
    return false;
  }
  function parseConcatenatedString() {
    let processed2 = false;
    parseWhitespaceAndSkipComments();
    while (text[i] === "+") {
      processed2 = true;
      i++;
      parseWhitespaceAndSkipComments();
      output = stripLastOccurrence(output, '"', true);
      const start = output.length;
      const parsedStr = parseString();
      if (parsedStr) {
        output = removeAtIndex(output, start, 1);
      } else {
        output = insertBeforeLastWhitespace(output, '"');
      }
    }
    return processed2;
  }
  function parseNumber() {
    const start = i;
    let num = "";
    let invalid = false;
    if (text[i] === "-") {
      num += text[i];
      i++;
      if (!isDigit(text[i]) && atEndOfNumber()) {
        num += "0";
      }
    }
    if (text[i] === "0" && isDigit(text[i + 1])) {
      invalid = true;
    }
    while (isDigit(text[i])) {
      num += text[i];
      i++;
    }
    if (text[i] === ".") {
      if (num === "" || num === "-") {
        num += "0";
      }
      num += text[i];
      i++;
      if (!isDigit(text[i])) {
        num += "0";
      }
      while (isDigit(text[i])) {
        num += text[i];
        i++;
      }
    }
    if (i > start) {
      if (text[i] === "e" || text[i] === "E") {
        if (num === "-") {
          invalid = true;
        }
        num += text[i];
        i++;
        if (text[i] === "-" || text[i] === "+") {
          num += text[i];
          i++;
        }
        if (!isDigit(text[i])) {
          num += "0";
        }
        while (isDigit(text[i])) {
          num += text[i];
          i++;
        }
      }
      if (!atEndOfNumber()) {
        i = start;
        return false;
      }
      output += invalid ? `"${text.substring(start, i)}"` : num;
      return true;
    }
    return false;
  }
  function parseKeywords() {
    return parseKeyword("true", "true") || parseKeyword("false", "false") || parseKeyword("null", "null") || // repair Python keywords True, False, None
    parseKeyword("True", "true") || parseKeyword("False", "false") || parseKeyword("None", "null");
  }
  function parseKeyword(name, value) {
    if (text.slice(i, i + name.length) === name && !isFunctionNameChar(text[i + name.length])) {
      output += value;
      i += name.length;
      return true;
    }
    return false;
  }
  function parseUnquotedString(isKey) {
    const start = i;
    if (isFunctionNameCharStart(text[i])) {
      while (i < text.length && isFunctionNameChar(text[i])) {
        i++;
      }
      let j = i;
      while (isWhitespace(text, j)) {
        j++;
      }
      if (text[j] === "(") {
        i = j + 1;
        parseValue();
        if (text[i] === ")") {
          i++;
          if (text[i] === ";") {
            i++;
          }
        }
        return true;
      }
    }
    while (i < text.length && !isUnquotedStringDelimiter(text[i]) && !isQuote(text[i]) && (!isKey || text[i] !== ":")) {
      i++;
    }
    if (text[i - 1] === ":" && regexUrlStart.test(text.substring(start, i + 2))) {
      while (i < text.length && regexUrlChar.test(text[i])) {
        i++;
      }
    }
    if (i > start) {
      while (isWhitespace(text, i - 1) && i > 0) {
        i--;
      }
      const symbol = text.slice(start, i);
      output += symbol === "undefined" ? "null" : JSON.stringify(symbol);
      if (text[i] === '"') {
        i++;
      }
      return true;
    }
  }
  function parseRegex() {
    if (text[i] === "/") {
      const start = i;
      i++;
      while (i < text.length && (text[i] !== "/" || text[i - 1] === "\\")) {
        i++;
      }
      i++;
      output += JSON.stringify(text.substring(start, i));
      return true;
    }
  }
  function prevNonWhitespaceIndex(start) {
    let prev = start;
    while (prev > 0 && isWhitespace(text, prev)) {
      prev--;
    }
    return prev;
  }
  function nextQuoteIsEndQuote(index) {
    let next = index + 1;
    while (next < text.length && isWhitespace(text, next)) {
      next++;
    }
    return next >= text.length || isDelimiter(text[next]);
  }
  function atEndOfNumber() {
    return i >= text.length || isDelimiter(text[i]) || isWhitespace(text, i);
  }
  function throwInvalidCharacter(char) {
    throw new JSONRepairError(`Invalid character ${JSON.stringify(char)}`, i);
  }
  function throwUnexpectedCharacter() {
    throw new JSONRepairError(`Unexpected character ${JSON.stringify(text[i])}`, i);
  }
  function throwUnexpectedEnd() {
    throw new JSONRepairError("Unexpected end of json string", text.length);
  }
  function throwObjectKeyExpected() {
    throw new JSONRepairError("Object key expected", i);
  }
  function throwColonExpected() {
    throw new JSONRepairError("Colon expected", i);
  }
  function throwInvalidUnicodeCharacter() {
    const chars = text.slice(i, i + 6);
    throw new JSONRepairError(`Invalid unicode character "${chars}"`, i);
  }
}
function atEndOfBlockComment(text, i) {
  return text[i] === "*" && text[i + 1] === "/";
}

// src/ai/loose-json.ts
function parseLooseJson(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return JSON.parse(jsonrepair(raw));
  }
}

// src/ai/tool-args.ts
var ENUM_ALIASES = {
  "open_shop.type": {
    smith: "blacksmith",
    smithy: "blacksmith",
    forge: "blacksmith",
    armorer: "blacksmith",
    armourer: "blacksmith",
    weaponsmith: "blacksmith",
    armory: "blacksmith",
    armoury: "blacksmith",
    weapons: "blacksmith",
    armor: "blacksmith",
    apothecary: "alchemist",
    herbalist: "alchemist",
    potions: "alchemist",
    potion: "alchemist",
    healer: "alchemist",
    inn: "tavern",
    pub: "tavern",
    alehouse: "tavern",
    taproom: "tavern",
    store: "general",
    market: "general",
    trader: "general",
    merchant: "general",
    "general store": "general",
    outfitter: "general",
    shop: "general",
    arcane: "magic",
    wizard: "magic",
    enchanter: "magic",
    curio: "magic",
    "magic shop": "magic"
  },
  "journal_update.kind": { job: "quest", task: "quest", mission: "quest", bounty: "quest", lore: "clue", secret: "clue", rumor: "clue", rumour: "clue", monster: "creature", location: "place", treasure: "item" },
  "journal_update.status": { accepted: "active", open: "active", ongoing: "active", done: "completed", complete: "completed", finished: "completed", success: "completed", lost: "failed", abandoned: "failed" },
  "take_rest.type": { "short rest": "short", "long rest": "long" },
  // Round 12 (seen in the v9 gate re-run: set_battle_map lighting "dim" was rejected and the map never went up).
  "set_battle_map.lighting": {
    dim: "dusk",
    twilight: "dusk",
    evening: "dusk",
    sunset: "dusk",
    dawn: "dusk",
    gloomy: "dusk",
    bright: "daylight",
    day: "daylight",
    sunny: "daylight",
    sunlight: "daylight",
    morning: "daylight",
    noon: "daylight",
    outdoor: "daylight",
    dark: "night",
    moonlit: "night",
    moonlight: "night",
    midnight: "night",
    pitch: "night",
    "lamp-lit": "indoor",
    lamplit: "indoor",
    "lamp lit": "indoor",
    candlelit: "indoor",
    torchlit: "indoor",
    firelit: "indoor",
    interior: "indoor",
    inside: "indoor",
    cave: "underground",
    cavern: "underground",
    dungeon: "underground",
    subterranean: "underground"
  },
  "award_loot.kind": { individual_treasure: "individual", pocket: "individual", coins: "individual", treasure: "hoard", chest: "hoard", lair: "hoard" }
};
var INFER = {
  open_shop: (a) => {
    if (a.type !== void 0 || a.close) return {};
    const hay = `${a.name ?? ""} ${a.keeper ?? ""}`.toLowerCase();
    const t = /smith|forge|anvil|armou?r|weapon|blade|steel/.test(hay) ? "blacksmith" : /apothecar|alchem|potion|herb|remed/.test(hay) ? "alchemist" : /arcan|wizard|magic|curio|enchant|wand/.test(hay) ? "magic" : /inn\b|tavern|pub\b|ale|flagon/.test(hay) ? "tavern" : hay.trim() ? "general" : "";
    return t ? { type: t } : {};
  },
  journal_update: (a) => a.kind === void 0 && (a.objectives || a.giver || a.status) ? { kind: "quest" } : {},
  set_scene: (a) => a.description === void 0 && typeof a.title === "string" && typeof a.mood === "string" ? { description: `${a.title}, ${a.mood}` } : {}
};
var TOOL_EXAMPLES = {
  open_shop: { type: "blacksmith", name: "Coldiron Forge", keeper: "Tamsin, broad-shouldered smith", settlement: "Harrowgate" },
  journal_update: { kind: "quest", title: "Safe Passage", summary: "Escort the spice caravan to Harrowgate", status: "active", giver: "Mistress Aldine", objectives: ["Reach the river crossing", "Deliver the caravan"] },
  introduce_npc: { name: "Dunstan Reed", species: "halfling", role: "tollkeeper", description: "Tiny man in a too-big coat", location: "the north bridge", disposition: "unfriendly", important: false },
  record_deed: { deed: "Put out the granary fire before the whole town", tags: ["fire brigade"], notoriety: 2, public: true, rumor: "They say the strangers carried the well up the hill!", reputation: [{ name: "Harrowgate", kind: "settlement", delta: 2 }] },
  award_loot: { kind: "individual", cr: 2, source: "the cultists" },
  set_scene: { title: "The Crooked Lantern", description: "Low beams, a sputtering hearth, sawdust on the floor", mood: "cozy" },
  set_scene_mood: { mood: "tavern" },
  lookup_rule: { query: "restrained condition" },
  roll_dice: { expr: "1d20+3", reason: "Athletics to force the door" },
  take_rest: { type: "long" },
  update_character_hp: { characterId: "Brann", delta: -9 },
  apply_damage: { target: "Goblin 2", damage: 7, damage_type: "slashing" },
  apply_condition: { characterId: "Brann", slug: "prone" },
  start_encounter: { monsters: [{ monster: "wolf", count: 2 }], scene: "forest road at night, broken wagon" },
  rule_spell_use: { spell: "Mage Hand", use: "lift the jailer keys from his belt", effect: "The spectral hand slips the key ring free" }
};
var typeList = (s) => Array.isArray(s.type) ? s.type : s.type ? [s.type] : [];
var isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
function parseListish(v) {
  const t = v.trim();
  if (/^\[[\s\S]*\]$/.test(t)) {
    try {
      const j = parseLooseJson(t);
      if (Array.isArray(j)) return j;
    } catch {
    }
    return t.slice(1, -1).split(",").map((x) => x.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean);
  }
  return null;
}
function coerce(v, s, at, fixes, aliasKey) {
  if (!s || v === void 0 || v === null) return v;
  const types = typeList(s);
  if (typeof v === "string") {
    if (types.includes("array")) {
      const list = parseListish(v) ?? (s.items && typeList(s.items).includes("string") ? v.split(/\s*[,;]\s*/).filter(Boolean) : null);
      if (list) {
        fixes.push(`${at}: list`);
        return list.map((x, i) => coerce(x, s.items, `${at}[${i}]`, fixes, aliasKey));
      }
    }
    if (types.includes("object") && /^\{[\s\S]*\}$/.test(v.trim())) {
      try {
        const j = parseLooseJson(v);
        fixes.push(`${at}: object`);
        return coerce(j, s, at, fixes, aliasKey);
      } catch {
      }
    }
    if ((types.includes("number") || types.includes("integer")) && /^\s*[+-]?\d+(\.\d+)?\s*$/.test(v)) {
      fixes.push(`${at}: number`);
      const n = Number(v);
      return types.includes("integer") && !types.includes("number") ? Math.round(n) : n;
    }
    if (types.includes("boolean") && /^(true|false|yes|no)$/i.test(v.trim())) {
      fixes.push(`${at}: boolean`);
      return /^(true|yes)$/i.test(v.trim());
    }
    if (s.enum && !s.enum.includes(v)) {
      const low = v.trim().toLowerCase();
      const hit = s.enum.find((e) => typeof e === "string" && e.toLowerCase() === low) ?? ENUM_ALIASES[aliasKey]?.[low] ?? ENUM_ALIASES[aliasKey]?.[low.replace(/[_-]+/g, " ")];
      if (hit !== void 0 && s.enum.includes(hit)) {
        fixes.push(`${at}: ${JSON.stringify(v)} \u2192 ${JSON.stringify(hit)}`);
        return hit;
      }
    }
    return v;
  }
  if (typeof v === "number" && types.includes("integer") && !types.includes("number") && !Number.isInteger(v)) {
    fixes.push(`${at}: integer`);
    return Math.round(v);
  }
  if (typeof v === "number" && types.includes("string") && !types.includes("number")) return String(v);
  if (isObj(v) && types.includes("array") && s.items && typeList(s.items).includes("object")) {
    fixes.push(`${at}: wrapped in a list`);
    return [coerce(v, s.items, `${at}[0]`, fixes, aliasKey)];
  }
  if (Array.isArray(v) && s.items) return v.map((x, i) => coerce(x, s.items, `${at}[${i}]`, fixes, aliasKey));
  if (isObj(v) && s.properties) {
    const out = { ...v };
    for (const [k, sub] of Object.entries(s.properties)) if (k in out) out[k] = coerce(out[k], sub, at ? `${at}.${k}` : k, fixes, aliasKey.includes(".") ? aliasKey : `${aliasKey}.${k}`);
    return out;
  }
  return v;
}
function typeOk(v, s) {
  const types = typeList(s);
  if (!types.length) return true;
  return types.some((t) => t === "integer" ? Number.isInteger(v) : t === "number" ? typeof v === "number" && Number.isFinite(v) : t === "array" ? Array.isArray(v) : t === "object" ? isObj(v) : t === "null" ? v === null : typeof v === t);
}
function validate(v, s, at, errs) {
  if (!typeOk(v, s)) {
    errs.push(`${at || "arguments"} must be ${typeList(s).join(" or ")}${s.enum ? ` (one of ${s.enum.join(", ")})` : ""}`);
    return;
  }
  if (s.enum && !s.enum.includes(v)) errs.push(`${at} must be one of ${s.enum.join(", ")} (got ${JSON.stringify(v)})`);
  if (isObj(v)) {
    for (const r of s.required ?? []) if (v[r] === void 0 || v[r] === null || v[r] === "") errs.push(`${at ? `${at}.` : ""}${r} is required${s.properties?.[r]?.enum ? ` (one of ${s.properties[r].enum.join(", ")})` : ""}`);
    for (const [k, sub] of Object.entries(s.properties ?? {})) if (v[k] !== void 0 && v[k] !== null) validate(v[k], sub, at ? `${at}.${k}` : k, errs);
  }
  if (Array.isArray(v) && s.items) v.forEach((x, i) => validate(x, s.items, `${at}[${i}]`, errs));
}
function checkToolArgs(def, raw) {
  const name = def?.function.name ?? "unknown";
  if (!def) return { ok: false, args: {}, errors: [`unknown function ${String(raw)}`], fixes: [], message: "That function doesn't exist this turn. Use only the functions offered, or just narrate." };
  let parsed = raw;
  const fixes = [];
  if (typeof raw === "string") {
    const t = raw.trim();
    if (!t) parsed = {};
    else
      try {
        parsed = JSON.parse(t);
      } catch {
        try {
          parsed = parseLooseJson(t);
          fixes.push("arguments: repaired JSON");
        } catch {
          return finish(name, {}, ["arguments are not valid JSON"], fixes);
        }
      }
  }
  if (parsed === null || parsed === void 0) parsed = {};
  if (!isObj(parsed)) return finish(name, {}, ["arguments must be a JSON object"], fixes);
  const schema = def.function.parameters ?? { type: "object", properties: {} };
  let args = coerce(parsed, schema, "", fixes, name);
  const inferred = INFER[name]?.(args) ?? {};
  for (const [k, v] of Object.entries(inferred)) {
    args = { ...args, [k]: v };
    fixes.push(`${k}: inferred ${JSON.stringify(v)}`);
  }
  const errs = [];
  validate(args, schema, "", errs);
  return finish(name, args, errs, fixes);
}
function finish(name, args, errors, fixes) {
  if (!errors.length) return { ok: true, args, errors, fixes };
  const ex = TOOL_EXAMPLES[name];
  const message = `${name} was not run: ${errors.join("; ")}.` + (ex ? ` A correct call looks like: ${name} ${JSON.stringify(ex)}.` : "") + ` Call ${name} once more with fixed arguments, or carry on narrating without it.`;
  return { ok: false, args, errors, fixes, message };
}
var ToolFailureGuard = class {
  failures = /* @__PURE__ */ new Map();
  blocked = /* @__PURE__ */ new Set();
  /** Record a failed call; returns the message to send back as the tool result. */
  fail(name, errors, message) {
    const sig = errors.slice().sort().join("|");
    const prev = this.failures.get(name) ?? [];
    prev.push(sig);
    this.failures.set(name, prev);
    const identical = prev.filter((s) => s === sig).length >= 2;
    if (identical || prev.length >= 3) {
      this.blocked.add(name);
      return `${name} failed again the same way, so it is switched off for this turn. Do not call it again \u2014 narrate the scene without it; the DM can do it by hand.`;
    }
    return message;
  }
  isBlocked(name) {
    return this.blocked.has(name);
  }
  blockedMessage(name) {
    return `${name} is switched off for this turn after repeated invalid calls. Narrate without it.`;
  }
};
function jsonEnd(s, i) {
  let depth = 0;
  let str = false;
  for (let k = i; k < s.length; k++) {
    const c = s[k];
    if (str) {
      if (c === "\\") k++;
      else if (c === '"') str = false;
    } else if (c === '"') str = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return k + 1;
  }
  return -1;
}
function extractTextToolCalls(content, offered) {
  const calls = [];
  const cut = [];
  const re = /(<tool_call>\s*)?(?:\b([a-z][a-z0-9]*(?:_[a-z0-9]+)+)\s*\(?\s*(\{)|(\{)\s*"name"\s*:)/gi;
  let m;
  while (m = re.exec(content)) {
    const start = m.index;
    const brace = m[3] ? start + m[0].length - 1 : start + m[0].indexOf("{", (m[1] ?? "").length);
    const end = jsonEnd(content, brace);
    if (end < 0) continue;
    let obj;
    try {
      obj = parseLooseJson(content.slice(brace, end));
    } catch {
      continue;
    }
    let name;
    let args;
    if (m[2]) {
      name = m[2].toLowerCase();
      args = obj;
    } else if (obj && typeof obj.name === "string") {
      name = obj.name.toLowerCase();
      args = obj.arguments ?? obj.parameters ?? {};
    }
    if (!name || !offered.has(name)) continue;
    let stop = end;
    const tail = /^\s*\)?\s*(<\/tool_call>)?/.exec(content.slice(end));
    if (tail) stop += tail[0].length;
    calls.push({ id: `text_${calls.length}`, type: "function", function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args ?? {}) } });
    cut.push([start, stop]);
    re.lastIndex = stop;
  }
  if (!calls.length) return { calls, rest: content };
  let rest = "";
  let at = 0;
  for (const [a, b] of cut) {
    rest += content.slice(at, a);
    at = b;
  }
  rest += content.slice(at);
  return { calls, rest: rest.replace(/\n{3,}/g, "\n\n").trim() };
}
function npcTagIntroductions(content, known = []) {
  const seen = new Set([...known].map((k) => k.toLowerCase()));
  const out = [];
  for (const m of String(content ?? "").matchAll(/<npc\s+name="([^"]{2,60})"(?:\s+traits="([^"]{0,200})")?/gi)) {
    const name = m[1].trim();
    if (!/^[A-Z]/.test(name) || /^(?:the|a|an)\s/i.test(name) || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push({ id: `npc_tag_${out.length}`, type: "function", function: { name: "introduce_npc", arguments: JSON.stringify({ name, description: (m[2] ?? "").trim() || name }) } });
  }
  return out;
}
var IDEMPOTENT_TOOLS = /* @__PURE__ */ new Set([
  "adventure_scene",
  "adventure_handout",
  "adventure_reveal",
  "set_scene",
  "set_scene_mood",
  "set_battle_map",
  "introduce_npc",
  "open_shop",
  "lookup_rule",
  "lookup_spell",
  "lookup_character_option",
  "search_secrets",
  "table_rule"
]);
var canon = (v) => JSON.stringify(v, (_k, x) => x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x);
function repeatedCall(name, args, earlier) {
  if (!IDEMPOTENT_TOOLS.has(name)) return false;
  const key = canon(args ?? {});
  return earlier.some((t) => t.name === name && t.result?.ok !== false && canon(t.args ?? {}) === key);
}
var REPEAT_RESULT = {
  ok: true,
  already: true,
  note: "Already done this turn with these exact arguments (see the earlier result). Do not call it again: narrate the scene for the players now."
};
export {
  IDEMPOTENT_TOOLS,
  REPEAT_RESULT,
  TOOL_EXAMPLES,
  ToolFailureGuard,
  checkToolArgs,
  extractTextToolCalls,
  npcTagIntroductions,
  repeatedCall
};
