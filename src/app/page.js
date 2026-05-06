'use client'

import { Button, Dropdown, Radio, Space, Switch, Upload, message } from 'antd'
import { DownOutlined, VideoCameraOutlined, SaveOutlined, UploadOutlined, PlayCircleOutlined } from '@ant-design/icons'

import { Camera } from '@mediapipe/camera_utils'
import { DrawingUtils } from '@mediapipe/tasks-vision'
import { useEffect, useRef, useState } from 'react'
import { Environment } from '@react-three/drei'
import { Canvas } from '@react-three/fiber'

import Avatar, { resetFace, resetBody, resetLegs, resetHands } from '@/components/avatar'
import CameraDisplay from '@/components/camera'
import Controls from '@/components/controls'
import { 
    CAM_WIDTH, CAM_HEIGHT, SCENES, DEFAULT_SCENE, 
    FULLBODY_LOOKAT, HALFBODY_LOOKAT, HEADONLY_LOOKAT, 
    LM_VIS_THRESH, lHIP, rHIP, 
    BODY_SMOOTHING_FRAMES, HAND_SMOOTHING_FRAMES
} from '@/utils/constants'
import {
    createTrackers,
    drawFaceLandmarks,
    drawBodyLandmarks,
    drawHandLandmarks,
    computeAvgLandmarks
} from '@/utils/tracker'
import './globals.css'
import Social from '@/components/social'

let trackersCreated = false
let faceTracker, bodyTracker, handTracker

let trackFace = true
let trackBody = true
let trackHands = true

const bodyFrames = []
const lHandFrames = []
const rHandFrames = []

export default function Home() {
    const [avatarUrl, setAvatarUrl] = useState('rehan.glb')
    const [faceLandmarks, setFaceLandmarks] = useState(null)
    const [bodyLandmarks, setBodyLandmarks] = useState(null)
    const [lHandLandmarks, setlHandLandmarks] = useState(null)
    const [rHandLandmarks, setrHandLandmarks] = useState(null)
    const [legsVisible, setLegsVisible] = useState(false)
    const [trackLegs, setTrackLegs] = useState(true)
    const [scene, setScene] = useState(DEFAULT_SCENE)
    const [lookAt, setLookAt] = useState(FULLBODY_LOOKAT)

    // --- RECORDING & PLAYBACK STATE ---
    const [isRecording, setIsRecording] = useState(false)
    const [playbackMode, setPlaybackMode] = useState(false)
    const [isPlaying, setIsPlaying] = useState(false)
    const recordingData = useRef([])
    const playbackData = useRef([])
    const playbackFrameIndex = useRef(0)
    const recordingStartTime = useRef(0)
    const animationFrameId = useRef(null)

    const video = useRef(null)
    const canvas = useRef(null)

    const currentTrackingData = useRef({ face: null, body: null, lHand: null, rHand: null })

    // Helper to safely clone MediaPipe data so it saves to JSON properly
    const cloneData = (data, isFace = false) => {
        if (!data) return null;
        const cloned = JSON.parse(JSON.stringify(data));
        
        // Fix: JSON.stringify ruins Float32Arrays. We must force it back to a standard Array
        if (isFace && cloned.facialTransformationMatrixes) {
            cloned.facialTransformationMatrixes = cloned.facialTransformationMatrixes.map(mat => ({
                ...mat,
                data: Object.values(mat.data) 
            }));
        }
        return cloned;
    }

    function processFrame(frame, drawingUtils) {    
        if (trackFace) {
            const trackingResult = faceTracker.detectForVideo(frame, performance.now())
            setFaceLandmarks(trackingResult)
            currentTrackingData.current.face = trackingResult
            drawFaceLandmarks(trackingResult.faceLandmarks, drawingUtils, CAM_HEIGHT / 1000)
        }

        if (trackBody) {
            const trackingResult = bodyTracker.detectForVideo(frame, performance.now())
            if (trackingResult.worldLandmarks && trackingResult.worldLandmarks.length > 0) {
                const landmarks = trackingResult.worldLandmarks[0]
                bodyFrames.push(landmarks)

                if (bodyFrames.length == BODY_SMOOTHING_FRAMES) {
                    computeAvgLandmarks(bodyFrames)
                    setBodyLandmarks(bodyFrames[0])
                    currentTrackingData.current.body = bodyFrames[0]
                    bodyFrames.shift()
                    setLegsVisible(landmarks[lHIP].visibility > LM_VIS_THRESH && landmarks[rHIP].visibility > LM_VIS_THRESH)
                }
            }
            drawBodyLandmarks(trackingResult.landmarks, drawingUtils, CAM_HEIGHT / 1000, CAM_HEIGHT / 500)
        }

        if (trackHands) {
            const trackingResult = handTracker.detectForVideo(frame, performance.now())
            let rHand = null, lHand = null;

            for (let handIdx = 0; handIdx < trackingResult.handedness.length; handIdx++) {
                const handedness = trackingResult.handedness[handIdx][0]['categoryName']
                const handFrames = (handedness == 'Left') ? lHandFrames : rHandFrames
                const landmarks = trackingResult.worldLandmarks[handIdx]
                handFrames.push(landmarks)

                if (handFrames.length == HAND_SMOOTHING_FRAMES) {
                    computeAvgLandmarks(handFrames)
                    if (handedness == 'Left') {
                        setlHandLandmarks(handFrames[0])
                        lHand = handFrames[0]
                    } else {
                        setrHandLandmarks(handFrames[0])
                        rHand = handFrames[0]
                    }
                    handFrames.shift()
                }
            }
            if(lHand) currentTrackingData.current.lHand = lHand
            if(rHand) currentTrackingData.current.rHand = rHand

            drawHandLandmarks(trackingResult.landmarks, drawingUtils, CAM_HEIGHT / 1000, CAM_HEIGHT / 1000)
        }

        if (isRecording) {
            const currentTime = performance.now() - recordingStartTime.current
            recordingData.current.push({
                time: currentTime,
                face: cloneData(currentTrackingData.current.face, true),
                body: cloneData(currentTrackingData.current.body),
                lHand: cloneData(currentTrackingData.current.lHand),
                rHand: cloneData(currentTrackingData.current.rHand)
            })
        }
    }

    useEffect(() => {
        if (playbackMode) return; 

        const canvasCtx = canvas.current.getContext('2d')
        const drawingUtils = new DrawingUtils(canvasCtx)
        let lastVideoTime = -1

        const camera = new Camera(video.current, {
            onFrame: async () => {
                if (!trackersCreated) {
                    [faceTracker, bodyTracker, handTracker] = await createTrackers()
                    trackersCreated = true
                }

                if (lastVideoTime != video.current.currentTime) {
                    lastVideoTime = video.current.currentTime
                    canvasCtx.save()
                    canvasCtx.clearRect(0, 0, canvas.current.width, canvas.current.height)
                    processFrame(video.current, drawingUtils)
                    canvasCtx.restore()
                }
            },
            width: CAM_WIDTH,
            height: CAM_HEIGHT
        })
        camera.start()

        return function cleanup() {
            camera.stop()
        }
    }, [playbackMode, isRecording])

    // --- PLAYBACK LOOP ---
    useEffect(() => {
        if (!playbackMode || !isPlaying) {
            if (animationFrameId.current) cancelAnimationFrame(animationFrameId.current)
            return
        }

        // Adjust start time so pausing/resuming doesn't break the timeline
        const currentFrameTime = playbackData.current[playbackFrameIndex.current]?.time || 0
        let startTime = performance.now() - currentFrameTime
        
        const playFrame = () => {
            const elapsed = performance.now() - startTime
            const frames = playbackData.current
            
            let nextIndex = playbackFrameIndex.current
            while (nextIndex < frames.length && frames[nextIndex].time < elapsed) {
                nextIndex++
            }

            if (nextIndex < frames.length) {
                const frame = frames[nextIndex]
                if (frame.face) setFaceLandmarks(frame.face)
                if (frame.body) setBodyLandmarks(frame.body)
                if (frame.lHand) setlHandLandmarks(frame.lHand)
                if (frame.rHand) setrHandLandmarks(frame.rHand)
                
                playbackFrameIndex.current = nextIndex
                animationFrameId.current = requestAnimationFrame(playFrame)
            } else {
                setIsPlaying(false)
                playbackFrameIndex.current = 0 
                message.success("Playback finished.")
            }
        }

        animationFrameId.current = requestAnimationFrame(playFrame)

        return () => {
            if (animationFrameId.current) cancelAnimationFrame(animationFrameId.current)
        }
    }, [playbackMode, isPlaying])

    const handleStartRecording = () => {
        recordingData.current = []
        recordingStartTime.current = performance.now()
        setIsRecording(true)
        message.info("Recording started...")
    }

    const handleStopRecording = () => {
        setIsRecording(false)
        if (recordingData.current.length === 0) return

        const dataStr = JSON.stringify(recordingData.current)
        const dataBlob = new Blob([dataStr], { type: 'application/json' })
        const url = URL.createObjectURL(dataBlob)
        
        const link = document.createElement('a')
        link.href = url
        link.download = `mesekai_recording_${new Date().getTime()}.json`
        document.body.appendChild(link)
        link.click()
        document.body.removeChild(link)
        
        message.success("Recording saved successfully!")
    }

    // Fix: The first argument in beforeUpload is the File itself, not an event 'info' object
    const handleFileUpload = (file) => {
        const reader = new FileReader()
        reader.onload = (e) => {
            try {
                const json = JSON.parse(e.target.result)
                playbackData.current = json
                setPlaybackMode(true)
                playbackFrameIndex.current = 0
                message.success("Recording loaded! Click Play.")
            } catch (err) {
                console.error(err)
                message.error("Invalid JSON recording file.")
            }
        }
        reader.readAsText(file)
        return false 
    }

    return (
        <>
            <div style={{ position: 'relative', width: '100vw', height: '100vh' }}>
                {!playbackMode && <CameraDisplay video={video} canvas={canvas}/>}
                
                <Canvas style={{ top: 0, left: 0, width: '100%', height: '100%' }}>
                    <Avatar
                        avatarUrl={avatarUrl}
                        userFace={faceLandmarks}
                        userBody={bodyLandmarks}
                        userLHand={lHandLandmarks}
                        userRHand={rHandLandmarks}
                        legsVisible={legsVisible}
                        trackLegs={trackLegs}
                    />
                    <Environment preset={scene} background={true} />
                    <Controls lookAt={lookAt} />
                </Canvas>

                <Space direction='vertical' align='start' style={{ position: 'absolute', top: '1%', left: '1%' }}>
                    
                    <Space style={{ background: 'rgba(0,0,0,0.5)', padding: '10px', borderRadius: '8px', marginBottom: '10px' }}>
                        {!playbackMode ? (
                            <>
                                {!isRecording ? (
                                    <Button type="primary" danger icon={<VideoCameraOutlined />} onClick={handleStartRecording}>
                                        Record
                                    </Button>
                                ) : (
                                    <Button type="primary" icon={<SaveOutlined />} onClick={handleStopRecording}>
                                        Stop & Save
                                    </Button>
                                )}
                                <Upload beforeUpload={handleFileUpload} showUploadList={false} accept=".json">
                                    <Button icon={<UploadOutlined />}>Load JSON</Button>
                                </Upload>
                            </>
                        ) : (
                            <>
                                <Button type="primary" icon={<PlayCircleOutlined />} onClick={() => setIsPlaying(!isPlaying)}>
                                    {isPlaying ? "Pause" : "Play"}
                                </Button>
                                <Button onClick={() => {
                                    setPlaybackMode(false)
                                    setIsPlaying(false)
                                    message.info("Returned to Live tracking.")
                                }}>
                                    Back to Live
                                </Button>
                            </>
                        )}
                    </Space>

                    <Switch checkedChildren='Face' unCheckedChildren='Face' defaultChecked disabled={playbackMode}
                        onChange={(checked) => { trackFace = checked; if (!checked) { setFaceLandmarks(null); resetFace(); } }}
                    />
                    <Switch checkedChildren='Body' unCheckedChildren='Body' defaultChecked disabled={playbackMode}
                        onChange={(checked) => {
                            trackBody = checked
                            if (checked) {
                                setLookAt(trackLegs ? FULLBODY_LOOKAT : HALFBODY_LOOKAT)
                            } else {
                                setBodyLandmarks(null); resetBody(); resetLegs(); setLookAt(HEADONLY_LOOKAT)
                            }
                        }}
                    />
                    <Switch checkedChildren='Legs' unCheckedChildren='Legs' defaultChecked disabled={!bodyLandmarks || playbackMode}
                        checked={trackLegs && bodyLandmarks}
                        onChange={(checked) => {
                            setTrackLegs(checked)
                            if (checked) setLookAt(FULLBODY_LOOKAT)
                            else { resetLegs(); setLookAt(HALFBODY_LOOKAT) }
                        }}
                    />
                    <Switch checkedChildren='Hands' unCheckedChildren='Hands' defaultChecked disabled={playbackMode}
                        onChange={(checked) => { trackHands = checked; if (!checked) { setlHandLandmarks(null); setrHandLandmarks(null); resetHands(); } }}
                    />

                    <Dropdown menu={{ items: SCENES, selectable: true, defaultSelectedKeys: [DEFAULT_SCENE], onClick: (event) => setScene(event.key) }}>
                        <Button size='small' style={{ fontSize: '0.75em' }}>
                            <Space>Scene <DownOutlined /></Space>
                        </Button>
                    </Dropdown>
                </Space>

                <Social />
            </div>
        </>
    )
}