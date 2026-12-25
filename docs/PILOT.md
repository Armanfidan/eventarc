# eventArc local pilot

Run two synthetic shows in separate organisations. Use a separate browser profile for each person. This build uses local HTTP, fixed sample identities and a shared test password. Keep real contracts, personal data and production credentials out of the pilot.

## Before the session

The facilitator follows the [runbook](OPERATIONS.md), checks the worker and opens [eventArc](http://127.0.0.1:5173) and [Mailpit](http://127.0.0.1:58025). Use Alex as organiser, Sam as a producer and Mia as a second producer. See [local accounts](../README.md#start-locally). Use fresh organisations named AYA rehearsal and Lone rehearsal so the sample fixtures stay intact.

## Run the show

1. As Alex, create both organisations using the organisation selector. In AYA, create Production and Finance roles. Assign Alex to Finance and invite Sam and Mia to Production. Open each local invitation in its recipient’s profile. In Lone, keep Alex as the sole member. Check that Sam and Mia can open AYA rehearsal and cannot access Lone rehearsal.
2. Create a blueprint in AYA. Add a **Before event** milestone with **Book venue** and **Confirm production** as required tasks. Assign both tasks to Production. Make the latter depend on the former. Add a separate required **Reconcile costs** task with **After event** selected, Production as assignee, a deadline two days after the show and approval mode with Finance as approver. Publish and create an event. Verify the preview before activation.
3. In **Details → Automation**, preview a reminder, overdue escalation and daily summary. Check recipients and timezone, then save. Activate and check **My work** and the inbox bell. Compare the timeline and lifecycle views. Confirm the dependent task is blocked and that completing its prerequisite releases it.
4. As Sam, create a task assigned directly to Sam. Open it in My work, expand **Hand over task**, select Mia and confirm. As Mia, open the assignment from the inbox and complete it. For role-only work, release a claim and have another role member claim it. A handover preserves any assigned role, so the original member may still see the task through that role.
5. Finish required production work and select **Mark event complete**. Check that closure still requires reconciliation. As Sam, submit the reconciliation and have Alex approve. Select **End event** and review Activity.
6. Independently create a short event in Lone. Open the same task in two windows before saving the first change. Try saving a second change, checking that stale writes prompt a refresh. Cancel the event and check that pending reminders stop. Verify that neither the event nor its notifications appeared in AYA.
7. Try a narrow viewport and keyboard navigation. Use Tab to reach **Skip to workspace**, Enter to open a task and Escape to close it. Edit a form, click outside, and use **Keep editing**. Check that the original input is intact.

## Collect feedback

Keep one copy of this table per session in an approved private workspace. Use role names and synthetic examples only. Do not include screenshots containing addresses, session cookies or invitation links.

| Scenario | Browser and width | Role | Expected | Observed | Completed without help? | Severity | Follow-up owner |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Handover | | | | | | | |
| Other | | | | | | | |

Ask each participant which deadline or blocker was hardest to find, which notification was unnecessary, and where they needed help. Record the first step they could not complete and the time it took. Stop the pilot for cross-organisation exposure, lost changes or unexpected external delivery. Reproduce with synthetic data and record the request ID when available. Retest the affected journey after a fix.
