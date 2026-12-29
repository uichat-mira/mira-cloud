import { Link } from "react-router";
import { jobStatus, readJobs } from "./jobs";

export function JobLinks({ view }: { view?: "tasks" | "artifacts" | "attention" }) {
  if (view === "attention") return null;
  let jobs;
  try {
    jobs = readJobs();
  } catch {
    return <p role="alert">暂时无法读取本标签页的委托。</p>;
  }
  const library = view === "artifacts";
  return (
    <>
      {jobs
        .filter((job) => !library || job.outputs.length)
        .map((job) => (
          <Link
            key={job.id}
            className="workbench-secondary-link"
            to={"/?job=" + job.id + (library ? "&night=library" : "")}
          >
            {job.title} · {library ? "查看成果" : jobStatus[job.state]}
          </Link>
        ))}
    </>
  );
}
