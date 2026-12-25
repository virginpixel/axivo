import { Fragment } from "react";

/**
 * An email address that may go onto a second line after its @, or a technical
 * name after a dot, underscore or slash, instead of holding a table column open.
 * Nothing is added to the text, so copying it gives the original.
 */
export function Breakable({ text }: { text: string }) {
  if (!/\S{16,}/.test(text)) return <>{text}</>;
  return (
    <>
      {text.split(text.includes("@") ? /(?<=@)/ : /(?<=[_/])|(?=\.)/).map((part, index) => (
        <Fragment key={index}>
          {index > 0 ? <wbr /> : null}
          {part}
        </Fragment>
      ))}
    </>
  );
}
