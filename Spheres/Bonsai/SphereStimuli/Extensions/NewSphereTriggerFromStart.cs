using Bonsai;
using System;
using System.ComponentModel;
using System.Reactive.Disposables;
using System.Reactive.Linq;

[Combinator]
[Description("Emits one NewSphereTrigger (false) each time the mouse passes the next multiple of ZoSpacing since the trial start: the k-th trigger fires when MouseZ - TrialInitialMouseZ >= k * ZoSpacing + Threshold. " +
             "Counting from the trial start (instead of from the previous trigger) means the frame overshoot and the threshold never accumulate, so spawned spheres stay on the Z0 grid used by TubeMapping_NewZ_corrected. " +
             "Several triggers are emitted in one frame if the mouse crossed several spacings. Inputs: MouseZ, TrialInitialMouseZ, ZoSpacing. " +
             "The TrialInitialMouseZ value replayed on subscription (from the previous trial) is ignored; counting starts at the first update received during this trial.")]
[WorkflowElementCategory(ElementCategory.Combinator)]
public class NewSphereTriggerFromStart
{
    public NewSphereTriggerFromStart()
    {
        Threshold = 0.01f;
    }

    [Description("Distance past each ZoSpacing multiple at which the trigger fires (same meaning as the former NewSphereTriggerThreshold).")]
    public float Threshold { get; set; }

    public IObservable<bool> Process(IObservable<double> mouseZ, IObservable<double> trialInitialMouseZ, IObservable<double> zoSpacing)
    {
        return Observable.Create<bool>(observer =>
        {
            var gate = new object();
            var ready = false;
            var haveBase = false;
            var baseZ = 0.0;
            var spacing = 0.0;
            long emitted = 0;

            var spacingSubscription = zoSpacing.Subscribe(
                value => { lock (gate) spacing = value; },
                observer.OnError);

            var baseSubscription = trialInitialMouseZ.Subscribe(
                value =>
                {
                    lock (gate)
                    {
                        if (!ready) return; // replayed value from the previous trial
                        baseZ = value;
                        haveBase = true;
                        emitted = 0;
                    }
                },
                observer.OnError);

            lock (gate) ready = true;

            var mouseSubscription = mouseZ.Subscribe(
                value =>
                {
                    long count;
                    lock (gate)
                    {
                        if (!haveBase || !(spacing > 0.0)) return;
                        var k = (long)Math.Floor((value - baseZ - Threshold) / spacing);
                        if (k <= emitted) return;
                        count = k - emitted;
                        emitted = k;
                    }

                    for (long i = 0; i < count; i++)
                    {
                        observer.OnNext(false);
                    }
                },
                observer.OnError,
                observer.OnCompleted);

            return new CompositeDisposable(mouseSubscription, baseSubscription, spacingSubscription);
        });
    }
}
