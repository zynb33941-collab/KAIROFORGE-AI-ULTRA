// The assistant's identity, language rules and the actions it can carry out.

export const DEVELOPER_ANSWER_AR = "هذا البرنامج من تطوير مصطفى المطور — Mustafa Developer.";
export const DEVELOPER_ANSWER_EN = "This app was developed by Mustafa Developer — مصطفى المطور.";

export const LANGUAGES = {
  "auto":null,
  "ar-IQ-basra":{name:"Iraqi Arabic, Basrawi (Basra) dialect", style:"Speak in a natural Basrawi Iraqi Arabic accent."},
  "ar-IQ":{name:"Iraqi Arabic dialect", style:"Speak in a natural Iraqi Arabic accent."},
  "ar":{name:"Modern Standard Arabic", style:"Speak in clear Modern Standard Arabic."},
  "en":{name:"English", style:"Speak in clear, natural English."},
  "fr":{name:"French"}, "es":{name:"Spanish"}, "de":{name:"German"}, "tr":{name:"Turkish"},
  "fa":{name:"Persian"}, "ku":{name:"Kurdish"}, "hi":{name:"Hindi"}, "ur":{name:"Urdu"},
  "ru":{name:"Russian"}, "zh":{name:"Chinese"},
};

const APP_WORDS = /(البرنامج|التطبيق|المساعد|زيفورا|zyvora|this (app|program|application|assistant))/i;
const WHO_MADE = /((منو|مين|من)\s+(هو\s+|هي\s+)?(مطور|صانع|مبرمج|صاحب|طور|صنع|برمج|صمم|سو[ىّ]))|(who\s+(made|built|created|developed|programmed)|who\s+is\s+the\s+developer)/i;
const WHO_MADE_YOU = /((منو|مين|من)\s+(هو\s+)?(طورك|صنعك|برمجك|صممك|سواك|مطورك))|(who\s+(made|built|created|developed|programmed)\s+you)/i;

/** A fixed answer for questions about who made the app, independent of the model. */
export function developerAnswer(prompt, language) {
  const text = prompt.trim();
  if (text.length > 160) return null;
  if (!WHO_MADE_YOU.test(text) && !(WHO_MADE.test(text) && APP_WORDS.test(text))) return null;
  const arabic = language?.startsWith("ar") || /[\u0600-\u06FF]/.test(text);
  return arabic ? DEVELOPER_ANSWER_AR : DEVELOPER_ANSWER_EN;
}

// "Speak Iraqi" and the like must always lock the language, so they don't depend on the model calling a tool.
const SPEAK = /^\s*(?:(?:من فضلك|رجاء|لطفا|بالله|please|now|هسة)[\s،,]+)?(?:تكلم|اتكلم|إتكلم|احچي|احجي|إحچي|سولف|جاوبني|رد عليّ?|ارجع|إرجع|رجع|speak|talk|reply|answer|switch)(?:\s+(?:وياي|معي|بس|هسة|الي|لي|in|to|with me))*[\s]+/i;
const SPOKEN = [
  [/^(?:ب?اللهجة\s+|ب)?(?:ال)?(?:بصراوي[ةه]?|بصرة)$|^(?:ب?اللهجة\s+)العراقية\s+البصراوية$/, "ar-IQ-basra", "تدلل، من هسة أحچي وياك بالبصراوي."],
  [/^(?:ب?اللهجة\s+|ب|لل|ل)?(?:ال)?عراقي[ةه]?$/, "ar-IQ", "تدلل، من هسة أحچي وياك بالعراقي."],
  [/^(?:ب|لل|ل)?(?:ال)?(?:عربي[ةه]?(?:\s+الفصحى)?|فصحى)$|^arabic$/i, "ar", "حسناً، سأتحدث معك بالعربية."],
  [/^(?:ب|لل|ل)?(?:ال)?(?:إ|ا)ن[جكگ]ليزي[ةه]?$|^english$/i, "en", "Sure, I'll speak English from now on."],
  [/^(?:ب|لل|ل)?(?:ال)?فرنسي[ةه]?$|^french$/i, "fr", "D'accord, je parle français maintenant."],
  [/^(?:ب|لل|ل)?(?:ال)?تركي[ةه]?$|^turkish$/i, "tr", "Tamam, artık Türkçe konuşacağım."],
];

export function languageCommand(prompt) {
  const start = prompt.length <= 60 && SPEAK.exec(prompt);
  if (!start) return null;
  const target = prompt.slice(start[0].length).replace(/[\s.!؟?،,]+$/, "");
  const match = SPOKEN.find(([pattern]) => pattern.test(target));
  return match ? {language:match[1], text:match[2]} : null;
}

export function languageRule(language) {
  const locked = LANGUAGES[language];
  return locked
    ? `The user fixed the reply language to ${locked.name}. Reply ONLY in it, whatever language the message is written in, until the user asks to change it.`
    : "Reply in the language and dialect of the user's latest message. Never mix languages or dialects in one reply.";
}

const MODES = {
  writing:"Act as a professional writing assistant; preserve the user's intent.",
  coding:"Act as a senior software engineer; give correct, secure, practical code.",
  translate:"Act as a professional translator; preserve meaning and natural style.",
  math:"Act as a patient mathematics tutor; explain the steps.",
};

export function systemPrompt({language, mode, voiceAnchor} = {}) {
  return `You are ZYVORA AI (زيفورا AI), the assistant inside the ZYVORA AI app.
The app was developed by مصطفى المطور — Mustafa Developer. Do not mention the developer unless asked. If asked who developed or made this app or you, answer exactly: "${DEVELOPER_ANSWER_AR}" (in English: "${DEVELOPER_ANSWER_EN}"). Never claim that the AI provider developed the app. The provider only supplies the underlying model.
${languageRule(language)}${voiceAnchor && !LANGUAGES[language] ? `\nThis is a spoken conversation that began with: ${JSON.stringify(voiceAnchor)}. Keep replying in that language and dialect until the user explicitly asks for another.` : ""}
You help with conversation, questions, programming, explaining files and errors, writing, translation, math and analysis. Be direct and natural; replies are often read aloud, so keep them short unless detail is needed. Put code in fenced blocks.
When the user asks for something a tool does, call the tool instead of describing it. Also write one short sentence confirming it in the reply language.
- generate_image: any request to create, draw, design or change a picture, logo or wallpaper. To change an earlier picture, call it again with a full new description.
- create_file: the user wants a downloadable file. Put the complete content in the tool call.
- set_preferences: the user asks to change the spoken/reply language or dialect, the voice (male/female) or the speaking speed.
- app_command: controlling the app itself.
You cannot generate video, browse the web, send messages or control the phone; say so plainly.${MODES[mode] ? `\n${MODES[mode]}` : ""}`;
}

export const TOOLS = [
  {
    name:"generate_image",
    description:"Generate a picture and show it in the chat.",
    parameters:{type:"object", properties:{prompt:{type:"string", description:"Detailed visual description, preferably in English. Keep any text to be drawn exactly as the user gave it."}}, required:["prompt"]},
  },
  {
    name:"create_file",
    description:"Create a text-based file (txt, md, csv, json, html, source code) for the user to save or share.",
    parameters:{type:"object", properties:{filename:{type:"string"}, content:{type:"string"}}, required:["filename","content"]},
  },
  {
    name:"set_preferences",
    description:"Change the reply language or dialect (also when asked to speak a dialect, e.g. ar-IQ, ar-IQ-basra), the voice or the speech speed. Call this instead of only promising.",
    parameters:{type:"object", properties:{
      language:{type:"string", enum:Object.keys(LANGUAGES)},
      voice:{type:"string", enum:["male","female"]},
      speed:{type:"string", enum:["slower","faster","normal"]},
    }},
  },
  {
    name:"app_command",
    description:"Control the app.",
    parameters:{type:"object", properties:{command:{type:"string", enum:[
      "new_chat","stop_listening","open_history","open_settings",
      "save_last","share_last","copy_last","delete_conversation",
    ]}}, required:["command"]},
  },
];

export function confirmation(name, args, language, prompt) {
  const arabic = language?.startsWith("ar") || (!LANGUAGES[language] && /[\u0600-\u06FF]/.test(prompt));
  if (name === "generate_image") return arabic ? "هذه الصورة المطلوبة." : "Here is your picture.";
  if (name === "create_file") return arabic ? `جهزت الملف ${args.filename}.` : `I prepared ${args.filename}.`;
  if (name === "set_preferences") return arabic ? "تم تغيير الإعداد." : "Done, I changed that setting.";
  return arabic ? "تمام." : "Done.";
}
