// La persona decide por lo que lee: no puede haber caracteres que no se vean, parezcan un espacio o reordenen el texto.
const DECEPTIVE = /[\p{C}\p{Default_Ignorable_Code_Point}\u2800]|[^\S ]/u;

export const isUnambiguous = (text: string) => !DECEPTIVE.test(text);
