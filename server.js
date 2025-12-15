const http = require("http");

const PORT = 3000;
const OLLAMA_URL = "http://localhost:11434/api/generate";
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || "neural-chat";

// Simple fallback responder used when Ollama is unavailable or errors.
function safeEvaluate(expr) {
  // Allow only numbers, parentheses, spaces and common operators
  if (!/^[0-9\.\s()+\-*/%]+$/.test(expr)) return null;
  try {
    // eslint-disable-next-line no-new-func
    const fn = new Function(`return (${expr})`);
    const result = fn();
    if (typeof result === "number" && isFinite(result)) return String(result);
    return null;
  } catch (e) {
    return null;
  }
}

function fallbackResponder(message) {
  const m = String(message || "").trim();
  if (!m) return "Please ask a question.";
  // arithmetic
  const mathMatch = m.match(/^([0-9\.\s()+\-*/%]+)$/);
  if (mathMatch) {
    const val = safeEvaluate(mathMatch[1]);
    if (val !== null) return `The answer is ${val}.`;
  }

  // greetings
  if (/\b(hi|hello|hey)\b/i.test(m)) return "Hello! How can I help you today?";

  // basic help fallback
  return "Sorry, the AI model is unavailable. Try pulling a smaller Ollama model (run 'ollama list' and 'ollama pull <model>') or freeing system RAM. I can evaluate simple arithmetic if you ask something like '2+2'.";
}

const server = http.createServer((req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    return res.end();
  }

  if (req.method === "POST" && req.url === "/message") {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", async () => {
      let message = "";
      try {
        const json = JSON.parse(body);
        message = json.message || "";
      } catch (e) {
        message = "";
      }

      if (!message.trim()) {
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*",
        });
        res.end(JSON.stringify({ reply: "Please ask a question." }));
        return;
      }

      try {
        console.log("Sending to Ollama:", message);
        const ollamaReq = http.request(
          OLLAMA_URL,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
          },
          (ollamaRes) => {
            let responseBody = "";
            ollamaRes.on("data", (chunk) => (responseBody += chunk.toString()));
            ollamaRes.on("end", () => {
              try {
                const json = JSON.parse(responseBody);
                console.log(
                  "Ollama raw JSON:",
                  JSON.stringify(json).slice(0, 2000)
                );
                if (json && json.error) {
                  const errMsg = String(json.error);
                  console.warn("Ollama returned error:", errMsg);
                  // Try to extract required vs available memory from the error string
                  const memMatch = errMsg.match(
                    /requires more system memory \(([^)]+)\) than is available \(([^)]+)\)/i
                  );
                  let userMessage = `Model error: ${errMsg}.`;
                  if (memMatch) {
                    const required = memMatch[1];
                    const available = memMatch[2];
                    userMessage += ` The model requires ${required} but only ${available} is available.`;
                    userMessage +=
                      " Options: (1) Free RAM (close apps), (2) pull a smaller model with `ollama list` and `ollama pull <model>`, or (3) run Ollama on a machine with more RAM.";
                    userMessage +=
                      " To switch models for this server, set the OLLAMA_MODEL environment variable and restart the Node server.";
                  } else {
                    userMessage +=
                      " Try pulling a smaller model (eg. 'ollama list' to see available models and 'ollama pull <model>' to download one) or run Ollama on a machine with more memory.";
                  }

                  // Use fallback responder so the website still works
                  const fallback = fallbackResponder(message);
                  res.writeHead(200, {
                    "Content-Type": "application/json",
                    "Access-Control-Allow-Origin": "*",
                  });
                  res.end(JSON.stringify({ reply: fallback }));
                  return;
                }

                // Prefer common fields, support output arrays, then stringified fallback
                let replyText = "";
                if (json.response) replyText = json.response;
                else if (Array.isArray(json.output)) {
                  replyText = json.output
                    .map((o) => (o && (o.content || o.text)) || "")
                    .join("");
                } else if (json.output && typeof json.output === "string")
                  replyText = json.output;
                else replyText = JSON.stringify(json);

                replyText = String(replyText || "").trim();
                console.log(
                  "Ollama reply (trimmed):",
                  replyText.slice(0, 1000)
                );

                // If the model returned an empty reply, fall back to local responder
                if (!replyText) {
                  console.warn(
                    "Ollama returned empty reply, using fallback responder"
                  );
                  const fallback = fallbackResponder(message);
                  res.writeHead(200, {
                    "Content-Type": "application/json",
                    "Access-Control-Allow-Origin": "*",
                  });
                  res.end(JSON.stringify({ reply: fallback }));
                  return;
                }

                res.writeHead(200, {
                  "Content-Type": "application/json",
                  "Access-Control-Allow-Origin": "*",
                });
                res.end(JSON.stringify({ reply: replyText }));
              } catch (e) {
                console.error("Parse error (non-stream):", e, responseBody);
                res.writeHead(500, {
                  "Content-Type": "application/json",
                  "Access-Control-Allow-Origin": "*",
                });
                res.end(
                  JSON.stringify({ reply: "Error parsing Ollama response." })
                );
              }
            });
          }
        );

        ollamaReq.on("error", (err) => {
          console.error("Ollama error:", err.message);
          // On network/request error, fall back to responder so UI remains usable
          const fallback = fallbackResponder(message);
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": "*",
          });
          res.end(JSON.stringify({ reply: fallback }));
        });

        // Use non-stream mode and a concise prompt template to reduce response size/latency
        const promptText = `You are a helpful assistant. Answer the user's question in 1-2 short sentences. If the user asks for a calculation, respond with the numeric result only.\nUser: ${message}\nAssistant:`;
        ollamaReq.write(
          JSON.stringify({
            model: OLLAMA_MODEL,
            prompt: promptText,
            stream: false,
          })
        );
        ollamaReq.end();
      } catch (err) {
        console.error("Server error:", err);
        res.writeHead(500, {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*",
        });
        res.end(
          JSON.stringify({
            reply: "Sorry, I encountered an error. Please try again.",
          })
        );
      }
    });
    return;
  }

  res.writeHead(404, {
    "Content-Type": "text/plain",
    "Access-Control-Allow-Origin": "*",
  });
  res.end("Not found");
});

server.listen(PORT, () =>
  console.log(`Chatbot server listening on http://localhost:${PORT}`)
);
