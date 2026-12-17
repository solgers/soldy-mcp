// Standard ui/message can start a turn. Only request an editable draft when
// the host explicitly advertises the extension, even if it supports messages.
globalThis.addChatReference = async (caps, request, selection, prompt) => {
  const drafts = caps.experimental?.["openai/message"];
  if (
    caps.message?.text &&
    drafts &&
    typeof drafts === "object" &&
    !Array.isArray(drafts)
  ) {
    const result = await request("ui/message", {
      role: "user",
      content: [
        {
          type: "text",
          text: JSON.stringify(selection),
          _meta: { "openai/title": "Context" },
        },
        { type: "text", text: prompt },
      ],
      _meta: { "openai/message": { target: "active", send: false } },
    });
    if (result?.isError) throw Error("Draft declined");
    return "Added to draft";
  }
  if (caps.updateModelContext) {
    const result = await request("ui/update-model-context", {
      structuredContent: selection,
    });
    if (result?.isError) throw Error("Selection declined");
  } else if (window.openai?.setWidgetState) {
    await window.openai.setWidgetState({
      ...window.openai.widgetState,
      ...selection,
    });
  } else {
    await navigator.clipboard.writeText(
      `${JSON.stringify(selection)}\n\n${prompt}`,
    );
    return "Copied. Paste into chat and add your prompt.";
  }
  return "References selected. Type your prompt in chat.";
};
