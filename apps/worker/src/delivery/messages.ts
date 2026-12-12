type Purpose =
  | 'register'
  | 'login'
  | 'step_up'
  | 'password_reset'
  | 'verify_email'
  | 'verify_phone'
  | 'account_deletion';

type Locale = 'en' | 'ar' | 'ur' | 'es' | 'fr' | 'pt';

type Templates = {
  subjects: Record<Purpose, string>;
  text: (code: string) => string;
  sms: (code: string) => string;
  newDevice: string;
  ignore: string;
};

const TEMPLATES: Record<Locale, Templates> = {
  en: {
    subjects: {
      register: 'Verify your Minglo account',
      login: 'Your Minglo sign-in code',
      step_up: 'Confirm it is you signing in to Minglo',
      password_reset: 'Reset your Minglo password',
      verify_email: 'Verify your email for Minglo',
      verify_phone: 'Verify your phone for Minglo',
      account_deletion: 'Confirm your Minglo account deletion',
    },
    text: (c) =>
      `Your Minglo code is ${c}. It expires in 10 minutes. Never share this code with anyone — Minglo staff will never ask for it.`,
    sms: (c) => `Minglo code: ${c}. Do not share it with anyone. Expires in 10 min.`,
    newDevice:
      'We noticed a sign-in from a new device. If this was not you, change your password now.',
    ignore: 'If you did not request this, you can ignore this message.',
  },
  ar: {
    subjects: {
      register: 'تأكيد حسابك في Minglo',
      login: 'رمز تسجيل الدخول إلى Minglo',
      step_up: 'أكّد أنك من يسجّل الدخول إلى Minglo',
      password_reset: 'إعادة تعيين كلمة مرور Minglo',
      verify_email: 'تأكيد بريدك الإلكتروني في Minglo',
      verify_phone: 'تأكيد رقم هاتفك في Minglo',
      account_deletion: 'تأكيد حذف حسابك في Minglo',
    },
    text: (c) =>
      `رمز Minglo الخاص بك هو ${c}. تنتهي صلاحيته خلال 10 دقائق. لا تشارك هذا الرمز مع أي أحد، فلن يطلبه منك فريق Minglo أبدًا.`,
    sms: (c) => `رمز Minglo: ${c}. لا تشاركه مع أحد. ينتهي خلال 10 دقائق.`,
    newDevice: 'لاحظنا تسجيل دخول من جهاز جديد. إن لم تكن أنت، غيّر كلمة المرور الآن.',
    ignore: 'إذا لم تطلب ذلك، يمكنك تجاهل هذه الرسالة.',
  },
  ur: {
    subjects: {
      register: 'اپنا Minglo اکاؤنٹ تصدیق کریں',
      login: 'آپ کا Minglo سائن ان کوڈ',
      step_up: 'تصدیق کریں کہ Minglo میں سائن ان آپ ہی کر رہے ہیں',
      password_reset: 'اپنا Minglo پاس ورڈ ری سیٹ کریں',
      verify_email: 'Minglo کے لیے اپنی ای میل تصدیق کریں',
      verify_phone: 'Minglo کے لیے اپنا فون تصدیق کریں',
      account_deletion: 'Minglo اکاؤنٹ ڈیلیٹ کرنے کی تصدیق کریں',
    },
    text: (c) =>
      `آپ کا Minglo کوڈ ${c} ہے۔ یہ 10 منٹ میں ختم ہو جائے گا۔ یہ کوڈ کسی کو نہ بتائیں، Minglo کا عملہ کبھی یہ کوڈ نہیں مانگے گا۔`,
    sms: (c) => `Minglo کوڈ: ${c}۔ کسی کو نہ بتائیں۔ 10 منٹ میں ختم۔`,
    newDevice:
      'ہم نے ایک نئے ڈیوائس سے سائن ان دیکھا ہے۔ اگر یہ آپ نہیں تھے تو ابھی اپنا پاس ورڈ بدلیں۔',
    ignore: 'اگر آپ نے یہ درخواست نہیں کی تو اس پیغام کو نظر انداز کر دیں۔',
  },
  es: {
    subjects: {
      register: 'Verifica tu cuenta de Minglo',
      login: 'Tu código de inicio de sesión de Minglo',
      step_up: 'Confirma que eres tú quien inicia sesión en Minglo',
      password_reset: 'Restablece tu contraseña de Minglo',
      verify_email: 'Verifica tu correo para Minglo',
      verify_phone: 'Verifica tu teléfono para Minglo',
      account_deletion: 'Confirma la eliminación de tu cuenta de Minglo',
    },
    text: (c) =>
      `Tu código de Minglo es ${c}. Caduca en 10 minutos. No compartas este código con nadie: el equipo de Minglo nunca te lo pedirá.`,
    sms: (c) => `Código de Minglo: ${c}. No lo compartas con nadie. Caduca en 10 min.`,
    newDevice:
      'Detectamos un inicio de sesión desde un dispositivo nuevo. Si no fuiste tú, cambia tu contraseña ahora.',
    ignore: 'Si no lo solicitaste, puedes ignorar este mensaje.',
  },
  fr: {
    subjects: {
      register: 'Vérifiez votre compte Minglo',
      login: 'Votre code de connexion Minglo',
      step_up: "Confirmez que c'est bien vous qui vous connectez à Minglo",
      password_reset: 'Réinitialisez votre mot de passe Minglo',
      verify_email: 'Vérifiez votre e-mail pour Minglo',
      verify_phone: 'Vérifiez votre téléphone pour Minglo',
      account_deletion: 'Confirmez la suppression de votre compte Minglo',
    },
    text: (c) =>
      `Votre code Minglo est ${c}. Il expire dans 10 minutes. Ne partagez jamais ce code : l'équipe Minglo ne vous le demandera jamais.`,
    sms: (c) => `Code Minglo : ${c}. Ne le partagez à personne. Expire dans 10 min.`,
    newDevice:
      "Nous avons détecté une connexion depuis un nouvel appareil. Si ce n'était pas vous, changez votre mot de passe maintenant.",
    ignore: "Si vous n'êtes pas à l'origine de cette demande, ignorez ce message.",
  },
  pt: {
    subjects: {
      register: 'Verifique sua conta Minglo',
      login: 'Seu código de acesso ao Minglo',
      step_up: 'Confirme que é você entrando no Minglo',
      password_reset: 'Redefina sua senha do Minglo',
      verify_email: 'Verifique seu e-mail para o Minglo',
      verify_phone: 'Verifique seu telefone para o Minglo',
      account_deletion: 'Confirme a exclusão da sua conta Minglo',
    },
    text: (c) =>
      `Seu código Minglo é ${c}. Ele expira em 10 minutos. Nunca compartilhe este código: a equipe do Minglo nunca vai pedi-lo.`,
    sms: (c) => `Código Minglo: ${c}. Não compartilhe com ninguém. Expira em 10 min.`,
    newDevice: 'Notamos um acesso de um novo dispositivo. Se não foi você, troque sua senha agora.',
    ignore: 'Se você não pediu isso, pode ignorar esta mensagem.',
  },
};

export const OTP_LOCALES = Object.keys(TEMPLATES) as Locale[];

function pick(locale: string | undefined): Templates {
  const base = (locale ?? 'en').slice(0, 2) as Locale;
  return TEMPLATES[base] ?? TEMPLATES.en;
}

/**
 * Plain-text OTP messages in the member's language (English fallback). Every
 * message tells the user never to share the code. The non-English copy has not
 * had a native-speaker review yet (see OWNER_TODO).
 */
export function otpMessage(
  purpose: Purpose,
  code: string,
  locale?: string,
): { subject: string; text: string; sms: string } {
  const tpl = pick(locale);
  const subject = tpl.subjects[purpose] ?? TEMPLATES.en.subjects[purpose] ?? 'Minglo';
  const warning = purpose === 'step_up' ? tpl.newDevice : tpl.ignore;
  return { subject, text: `${tpl.text(code)}\n\n${warning}`, sms: tpl.sms(code) };
}
