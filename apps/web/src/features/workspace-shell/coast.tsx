import coastline from "./coast.svg";

export function Coast({ morning = false }: { morning?: boolean }) {
  return (
    <img
      className="night-coast"
      alt=""
      draggable={false}
      width={650}
      height={274}
      src={morning ? coastline + "#morning" : coastline}
    />
  );
}
