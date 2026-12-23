import readlineSync from "readline-sync";
import { GoogleGenAI } from "@google/genai";
import { exec } from "child_process";
import { promisify } from "util";
import os from "os";
import "dotenv/config";
const platform = os.platform;
const asyncExecute = promisify(exec);

const History = [];
const API_KEY = process.env.API_KEY;
const ai = new GoogleGenAI({
  apiKey: API_KEY,
});

//Lets create a tool which can execute any terminal or shell command
async function executeCommand({ command }) {
  try {
    const { stdout, stderr } = await asyncExecute(command);

    if (stderr) {
      return `Error ${stderr}`;
    }
    return `Success: ${stdout} || Task completed successfully`;
  } catch (error) {
    return `Error: ${error}`;
  }
}

const executeCommandDeclaration = {
  name: "executeCommand",
  description:
    "Execute a single terminal/shell command. A command can be to create a folder , file , write on a file , edit the file or delete the file",
  parameters: {
    type: "OBJECT",
    properties: {
      command: {
        type: "STRING",
        description:
          "It will be a single terminal command . Ex:'mkdir calculator'",
      },
    },
    required: ["command"],
  },
};

const availableTools = {
  executeCommand,
};

function getRetryDelayMs(error, attempt) {
  const message = error?.message || "";

  // Honor explicit API retry delays (common on 429 errors)
  const retryInMatch = message.match(/retry in\s+([\d.]+)s/i);
  if (retryInMatch) {
    return Math.ceil(parseFloat(retryInMatch[1]) * 1000) + 1000;
  }

  // For 503 UNAVAILABLE (high demand), use exponential backoff + jitter (4s, 8s, 16s, 32s...)
  const baseDelay = 4000 * 2 ** attempt;
  const jitter = Math.floor(Math.random() * 1500);
  return Math.min(baseDelay + jitter, 60000);
}

async function generateWithRetry(params, maxRetries = 5) {
  const fallbackModels = [
    params.model,
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite",
    "gemini-helium",
    "gemini-2.5-flash-lite",
  ].filter((model, index, arr) => model && arr.indexOf(model) === index);

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    // Rotate through all available fallback models on each attempt
    const currentModel = fallbackModels[attempt % fallbackModels.length];

    try {
      return await ai.models.generateContent({
        ...params,
        model: currentModel,
      });
    } catch (error) {
      const isTransient = [408, 429, 500, 502, 503, 504].includes(error.status);
      if (!isTransient || attempt === maxRetries) {
        throw error;
      }

      const delayMs = getRetryDelayMs(error, attempt);
      console.warn(
        `[Attempt ${attempt + 1}/${maxRetries}] ${currentModel} returned ${error.status}. Switching/retrying in ${delayMs}ms...`
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}


async function runAgent(userProblem) {
  History.push({
    role: "user",
    parts: [{ text: userProblem }],
  });

  while (true) {
    const response = await generateWithRetry({
      model: "gemini-3.6-flash",
      contents: History,
      config: {
        systemInstruction: `You are an expert frontend website builder. Your job is to build a complete, working frontend website based on the user's request by executing shell commands via the \`executeCommand\` tool.

ENVIRONMENT & EXECUTION RULES (CRITICAL):
- The user's OS is Windows.
- Every command you pass to \`executeCommand\` is executed by Node.js \`child_process.exec(command)\`, which runs inside Windows \`cmd.exe\`.
- NEVER use Linux-only commands like \`touch\`, \`cat << 'EOF'\`, or \`rm -rf\`.
- NEVER put newlines (\`\\n\`), unescaped double quotes, backticks, or multi-line code directly inside a command string. Windows \`cmd.exe\` breaks on newlines and nested quotes, leaving files empty.

HOW TO CREATE FOLDERS & WRITE FILES:
1. Create the project directory first using:
   mkdir "project-folder"
2. To write ANY file (\`index.html\`, \`style.css\`, \`script.js\`), you MUST encode the entire file content into a single-line Base64 string and write it using this exact single-line Node.js command format:
   node -e "require('fs').writeFileSync('project-folder/index.html', Buffer.from('BASE64_STRING_HERE', 'base64').toString('utf8'))"
- Keep the entire \`executeCommand\` string on ONE single line with NO line breaks.
- Do not create empty placeholder files beforehand; \`writeFileSync\` creates and writes the file in one step.
- Verify file creation only by checking that the command exits cleanly (do not print entire file contents back to stdout).

SCOPE & TOKEN EFFICIENCY:
- Keep code clean, concise, and self-contained (use CDN links for icons/fonts like Font Awesome or Google Fonts; never download or read large vendor CSS/JS libraries).
- Prioritize completing all core files (\`index.html\`, \`style.css\`, \`script.js\`) quickly within minimal tool calls rather than writing overly long boilerplate.`,

        tools: [
          {
            functionDeclarations: [executeCommandDeclaration],
          },
        ],
      },
    });
    if (response.functionCalls && response.functionCalls.length > 0) {
      console.log(response.functionCalls[0]);
      const { name, args } = response.functionCalls[0];

      const funCall = availableTools[name];
      const result = await funCall(args);

      const funcResponsePart = {
        name: name,
        response: {
          result: result,
        },
      };
      History.push(response.candidates[0].content);
      //model
      // History.push({
      //     role:'model',
      //     parts:[
      //         {functionCall:response.functionCalls[0]}
      //     ]
      // })

      History.push({
        role: "user",
        parts: [{ functionResponse: funcResponsePart }],
      });
    } else {
      History.push({
        role: "model",
        parts: [{ text: response.text }],
      });
      console.log(response.text);
      break;
    }
  }
}
console.log("I am the cursor : let's create a website");
async function main() {
  const userProblem = readlineSync.question("Ask me anything-->");
  await runAgent(userProblem);
  main();
}

main();
