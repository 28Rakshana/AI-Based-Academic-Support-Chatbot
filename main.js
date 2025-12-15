const chatBox = document.querySelector(".chat-box");
const inputField = chatBox?.querySelector('input[type="text"]');
const Button = chatBox?.querySelector("button");
const chatBoxBody = chatBox?.querySelector(".chat-box-body");

if (Button) Button.addEventListener("click", sendMessage);
if (inputField)
  inputField.addEventListener("keypress", function (event) {
    if (event.key === "Enter") {
      sendMessage();
    }
  });

function sendMessage() {
  if (!inputField || !chatBoxBody)
    return console.error("Missing chat DOM elements");

  const message = inputField.value.trim();
  if (!message) return; // don't send empty messages
  inputField.value = "";
  chatBoxBody.innerHTML += `<div class="message">${escapeHtml(message)}</div>`;
  // show immediate typing indicator to improve perceived responsiveness
  const typingId = `typing-${Date.now()}`;
  chatBoxBody.innerHTML += `<div id="${typingId}" class="response meta">Assistant is typing...</div>`;
  scrollToBottom();
  // disable input while waiting
  inputField.disabled = true;
  Button.disabled = true;

  fetch("http://localhost:3000/message", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ message }),
  })
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    })
    .then((data) => {
      console.log("Server response:", data);
      const reply = data?.reply ?? "(no reply)";
      console.log("Reply to display:", reply);
      // remove typing indicator
      const typingEl = document.getElementById(typingId);
      if (typingEl) typingEl.remove();
      chatBoxBody.innerHTML += `<div class="response">${escapeHtml(
        reply
      )}</div>`;
      scrollToBottom();
    })
    .catch((err) => {
      console.error("Fetch error:", err);
      const typingEl = document.getElementById(typingId);
      if (typingEl) typingEl.remove();
      chatBoxBody.innerHTML += `<div class="response error">Error: could not get reply</div>`;
      scrollToBottom();
    })
    .finally(() => {
      // re-enable input
      inputField.disabled = false;
      Button.disabled = false;
      inputField.focus();
    });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function scrollToBottom() {
  chatBoxBody.scrollTop = chatBoxBody.scrollHeight;
}
